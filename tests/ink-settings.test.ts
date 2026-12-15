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
});
