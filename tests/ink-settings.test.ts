import { describe, expect, it } from "vitest";
import { useSettingsStore } from "../src/core/store";
import { validateSyncDomain } from "../src/core/lib/sync-schemas";

type Migrate = (state: unknown, version: number) => {
    settings: Record<string, any>;
};

function migrate(): Migrate {
    const options = (useSettingsStore as any).persist?.getOptions?.();
    expect(options).toBeDefined();
    return options.migrate as Migrate;
}

function persistedSnapshot(mutate?: (state: any) => void) {
    const options = (useSettingsStore as any).persist.getOptions();
    const state = JSON.parse(JSON.stringify(options.partialize(useSettingsStore.getState())));
    mutate?.(state);
    return { state, version: options.version ?? 16 };
}

async function withRehydrated(persisted: unknown, run: () => void | Promise<void>) {
    const originalState = useSettingsStore.getState();
    const originalStorage = useSettingsStore.persist.getOptions().storage;
    useSettingsStore.persist.setOptions({
        storage: {
            getItem: () => persisted as any,
            setItem: () => {},
            removeItem: () => {},
        },
    });
    try {
        await useSettingsStore.persist.rehydrate();
        await run();
    } finally {
        useSettingsStore.persist.setOptions({ storage: originalStorage });
        useSettingsStore.setState(originalState);
    }
}

describe("ink settings preferences", () => {
    it("defaults to blue and medium", () => {
        const reader = useSettingsStore.getState().settings.readerSettings;
        expect(reader.inkColor).toBe("blue");
        expect(reader.inkWidth).toBe(2);
    });

    it("persists updated ink preferences through settings state", () => {
        const original = useSettingsStore.getState();
        try {
            useSettingsStore.getState().updateReaderSettings({ inkColor: "red", inkWidth: 3 });
            expect(useSettingsStore.getState().settings.readerSettings.inkColor).toBe("red");
            expect(useSettingsStore.getState().settings.readerSettings.inkWidth).toBe(3);
        } finally {
            useSettingsStore.getState().updateReaderSettings({ inkColor: "blue", inkWidth: 2 });
            useSettingsStore.setState(original);
        }
    });

    it("keeps ink preferences through sync schema validation", () => {
        const settings = useSettingsStore.getState().settings;
        const validated = validateSyncDomain("settings", JSON.stringify({
            ...settings,
            readerSettings: { ...settings.readerSettings, inkColor: "purple", inkWidth: 1 },
        })) as { readerSettings: { inkColor?: string; inkWidth?: number } };
        expect(validated.readerSettings.inkColor).toBe("purple");
        expect(validated.readerSettings.inkWidth).toBe(1);
    });

    it("persists ink preferences through serialization and rehydration", async () => {
        const originalState = useSettingsStore.getState();
        const originalStorage = useSettingsStore.persist.getOptions().storage;
        let saved: any = null;
        useSettingsStore.persist.setOptions({
            storage: {
                getItem: () => saved,
                setItem: (_name, value) => { saved = value; },
                removeItem: () => { saved = null; },
            },
        });
        try {
            useSettingsStore.getState().updateReaderSettings({ inkColor: "red", inkWidth: 3 });
            expect(saved).not.toBeNull();
            const serialized = JSON.parse(JSON.stringify(saved));
            expect(serialized.state.settings.readerSettings.inkColor).toBe("red");
            expect(serialized.state.settings.readerSettings.inkWidth).toBe(3);

            useSettingsStore.getState().resetReaderSettings();
            expect(useSettingsStore.getState().settings.readerSettings.inkColor).toBe("blue");
            expect(useSettingsStore.getState().settings.readerSettings.inkWidth).toBe(2);

            saved = serialized;
            await useSettingsStore.persist.rehydrate();
            expect(useSettingsStore.getState().settings.readerSettings.inkColor).toBe("red");
            expect(useSettingsStore.getState().settings.readerSettings.inkWidth).toBe(3);
        } finally {
            useSettingsStore.persist.setOptions({ storage: originalStorage });
            useSettingsStore.setState(originalState);
        }
    });

    it("fills ink defaults when rehydrating reader settings persisted before ink preferences", async () => {
        const persisted = persistedSnapshot((state) => {
            delete state.settings.readerSettings.inkColor;
            delete state.settings.readerSettings.inkWidth;
            state.settings.readerSettings.fontSize = 24;
        });
        await withRehydrated(persisted, () => {
            const reader = useSettingsStore.getState().settings.readerSettings;
            expect(reader.inkColor).toBe("blue");
            expect(reader.inkWidth).toBe(2);
            expect(reader.fontSize).toBe(24);
        });
    });

    it.each([
        ["missing readerSettings", (state: any) => { delete state.settings.readerSettings; }],
        ["null readerSettings", (state: any) => { state.settings.readerSettings = null; }],
        ["string readerSettings", (state: any) => { state.settings.readerSettings = "broken"; }],
        ["array readerSettings", (state: any) => { state.settings.readerSettings = ["broken"]; }],
        ["null settings", (state: any) => { state.settings = null; }],
        ["string settings", (state: any) => { state.settings = "broken"; }],
        ["array settings", (state: any) => { state.settings = ["broken"]; }],
    ])("normalizes %s during current-version rehydration", async (_label, mutate) => {
        const persisted = persistedSnapshot(mutate);
        await withRehydrated(persisted, () => {
            const settings = useSettingsStore.getState().settings;
            expect(settings.readerSettings.inkColor).toBe("blue");
            expect(settings.readerSettings.inkWidth).toBe(2);
            expect(settings.readerSettings.theme).toBe("dark");
        });
    });

    it("fills ink defaults when migrating settings persisted before ink preferences existed", () => {
        const migrated = migrate()({
            settings: {
                theme: "light",
                readerSettings: {
                    theme: "light",
                    fontSize: 22,
                    margins: 15,
                },
            },
        }, 15);
        expect(migrated.settings.readerSettings.inkColor).toBe("blue");
        expect(migrated.settings.readerSettings.inkWidth).toBe(2);
        expect(migrated.settings.readerSettings.theme).toBe("light");
        expect(migrated.settings.readerSettings.fontSize).toBe(22);
        expect(migrated.settings.readerSettings.margins).toBe(15);
        expect(migrated.settings.theme).toBe("light");
    });

    it("preserves explicit ink preferences when migrating", () => {
        const migrated = migrate()({
            settings: {
                readerSettings: {
                    inkColor: "green",
                    inkWidth: 3,
                },
            },
        }, 15);
        expect(migrated.settings.readerSettings.inkColor).toBe("green");
        expect(migrated.settings.readerSettings.inkWidth).toBe(3);
    });

    it.each([
        ["missing settings", {}],
        ["missing readerSettings", { settings: { theme: "light" } }],
        ["null readerSettings", { settings: { theme: "light", readerSettings: null } }],
        ["string readerSettings", { settings: { theme: "light", readerSettings: "broken" } }],
        ["array readerSettings", { settings: { theme: "light", readerSettings: ["broken"] } }],
    ])("fills ink defaults when migrating %s at version 15", (_label, legacyState) => {
        const migrated = migrate()(legacyState, 15);
        expect(migrated.settings.readerSettings.inkColor).toBe("blue");
        expect(migrated.settings.readerSettings.inkWidth).toBe(2);
    });

    it.each([null, "broken", 42, ["broken"]])(
        "migrates malformed settings %j without throwing",
        (settings) => {
            const migrated = migrate()({ settings }, 15);
            expect(migrated.settings.readerSettings.inkColor).toBe("blue");
            expect(migrated.settings.readerSettings.inkWidth).toBe(2);
            expect(migrated.settings.theme).toBe("dark");
        },
    );

    it("defaults highlight color to yellow independently from ink", () => {
        const reader = useSettingsStore.getState().settings.readerSettings;
        expect(reader.highlightColor).toBe("yellow");
        expect(reader.inkColor).toBe("blue");
    });

    it("persists updated highlight color without changing ink", () => {
        const original = useSettingsStore.getState();
        try {
            useSettingsStore.getState().updateReaderSettings({ highlightColor: "green" });
            const reader = useSettingsStore.getState().settings.readerSettings;
            expect(reader.highlightColor).toBe("green");
            expect(reader.inkColor).toBe("blue");
            useSettingsStore.getState().resetReaderSettings();
            expect(useSettingsStore.getState().settings.readerSettings.highlightColor).toBe("yellow");
        } finally {
            useSettingsStore.setState(original);
        }
    });

    it("keeps highlight color through sync schema validation and accepts old settings without it", () => {
        const settings = useSettingsStore.getState().settings;
        const validated = validateSyncDomain("settings", JSON.stringify({
            ...settings,
            readerSettings: { ...settings.readerSettings, highlightColor: "green" },
        })) as { readerSettings: { highlightColor?: string; inkColor?: string } };
        expect(validated.readerSettings.highlightColor).toBe("green");

        const { highlightColor: _omitted, ...legacyReaderSettings } = settings.readerSettings;
        const legacy = validateSyncDomain("settings", JSON.stringify({
            ...settings,
            readerSettings: legacyReaderSettings,
        })) as { readerSettings: { highlightColor?: string } };
        expect(legacy.readerSettings.highlightColor).toBeUndefined();
    });

    it("fills highlight default when rehydrating or migrating settings without it", async () => {
        const persisted = persistedSnapshot((state) => {
            delete state.settings.readerSettings.highlightColor;
            state.settings.readerSettings.inkColor = "red";
            state.settings.readerSettings.fontSize = 24;
        });
        await withRehydrated(persisted, () => {
            const reader = useSettingsStore.getState().settings.readerSettings;
            expect(reader.highlightColor).toBe("yellow");
            expect(reader.inkColor).toBe("red");
            expect(reader.fontSize).toBe(24);
        });

        const migrated = migrate()({
            settings: {
                readerSettings: {
                    theme: "light",
                    fontSize: 22,
                    inkColor: "green",
                },
            },
        }, 16);
        expect(migrated.settings.readerSettings.highlightColor).toBe("yellow");
        expect(migrated.settings.readerSettings.inkColor).toBe("green");
        expect(migrated.settings.readerSettings.fontSize).toBe(22);
    });
});
