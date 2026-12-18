import { beforeEach, describe, expect, it, vi } from "vitest";

const getKv = vi.fn(async (_key: string) => "true");
const setKv = vi.fn(async (_key: string, _value: string) => {});
const deleteKv = vi.fn(async (_key: string) => {});

vi.mock("../src/core/lib/sqlite-storage", () => ({
    sqliteGetKv: (key: string) => getKv(key),
    sqliteSetKv: (key: string, value: string) => setKv(key, value),
    sqliteDeleteKv: (key: string) => deleteKv(key),
}));

import {
    SYNC_PROVISIONED_KV_KEY,
    clearProvisionedFlag,
    markProvisioned,
    syncRuntime,
    wasAlreadyProvisioned,
} from "../src/core/lib/sync-runtime-state";

describe("Modu sync provisioning storage", () => {
    beforeEach(() => {
        getKv.mockClear();
        setKv.mockClear();
        deleteKv.mockClear();
        getKv.mockResolvedValue("true");
        syncRuntime.forceReProvision = false;
    });

    it("uses the shared modu_sync_provisioned KV key", async () => {
        expect(SYNC_PROVISIONED_KV_KEY).toBe("modu_sync_provisioned");
        expect(await wasAlreadyProvisioned()).toBe(true);
        expect(getKv).toHaveBeenCalledWith("modu_sync_provisioned");
        await markProvisioned();
        expect(setKv).toHaveBeenCalledWith("modu_sync_provisioned", "true");
        await clearProvisionedFlag();
        expect(deleteKv).toHaveBeenCalledWith("modu_sync_provisioned");
    });
});
