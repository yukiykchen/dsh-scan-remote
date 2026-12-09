import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import type { AccessClientInfo } from "../src/access-info.js";

function claimToken(): string {
  return randomBytes(32).toString("base64url");
}

function claimHash(token: string): string {
  return createHash("sha256").update(Buffer.from(token, "base64url")).digest("hex");
}

const info: AccessClientInfo = {
  platform: "android",
  deviceLabel: "Test phone",
  osVersion: "34",
};

function pairOne(store: Store, hostName: string, existingHostId?: string, sealedName?: string) {
  const token = claimToken();
  const session = store.createPairSession(claimHash(token), hostName, existingHostId);
  const claimed = store.claimPair(session.pairId, token, info, sealedName);
  assert.equal(typeof claimed, "object");
  const confirmed = store.confirmPair(session.pairId, session.confirmSecret);
  assert.equal(typeof confirmed, "object");
  return {
    token,
    claimed: claimed as { hostId: string; clientId: string; clientToken: string },
    confirmed: confirmed as { hostId: string; hostToken: string | null },
  };
}

test("pair clients expose sealed names and mark the caller", async () => {
  const dir = await mkdtemp(join(tmpdir(), "relay-pair-clients-"));
  const store = new Store(join(dir, "relay.sqlite"));
  try {
    const first = pairOne(store, "Host", undefined, "sealed-first");
    const hostId = first.confirmed.hostId;
    pairOne(store, "Host", hostId, undefined);

    const clients = store.listClients(hostId);
    assert.equal(clients.length, 2);
    assert.equal(clients[0].sealedName, "sealed-first");
    assert.equal(clients[1].sealedName, null);
    assert.equal(clients[0].online, false);
    assert.equal(clients[0].id, first.claimed.clientId);
  } finally {
    store.close();
  }
});

test("revoking the group clears every client and the host token", async () => {
  const dir = await mkdtemp(join(tmpdir(), "relay-revoke-group-"));
  const store = new Store(join(dir, "relay.sqlite"));
  try {
    const first = pairOne(store, "Host");
    const hostId = first.confirmed.hostId;
    pairOne(store, "Host", hostId);
    const hostToken = first.confirmed.hostToken as string;

    const revoked = store.revokeGroup(hostId);
    assert.equal(revoked.clientIds.length, 2);
    assert.equal(store.activeClientCount(hostId), 0);
    assert.equal(store.findHostByToken(hostId, hostToken), null);
  } finally {
    store.close();
  }
});

test("removing a computer leaves phones in the group", async () => {
  const dir = await mkdtemp(join(tmpdir(), "relay-remove-host-"));
  const store = new Store(join(dir, "relay.sqlite"));
  try {
    const first = pairOne(store, "Host");
    const hostId = first.confirmed.hostId;
    assert.equal(store.removeHost(hostId), true);
    assert.equal(store.removeHost(hostId), false);
    assert.equal(store.activeClientCount(hostId), 1);
    assert.equal(store.listClients(hostId).length, 1);
  } finally {
    store.close();
  }
});
