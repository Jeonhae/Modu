import type { ReaderSettings } from "../../../core/types";
import { clampReaderZoomByFlow } from "./reader-page-helpers";

export interface EffectiveReaderSettingsContext {
    isPdfFormat: boolean;
    isArticle: boolean;
    isMobileViewport: boolean;
}

export function resolveEffectiveReaderSettings(
    settings: ReaderSettings,
    context: EffectiveReaderSettingsContext,
): ReaderSettings {
    if (context.isPdfFormat) return settings;
    const flow = context.isArticle ? "scroll" : settings.flow;
    const layout = context.isMobileViewport ? "single" : settings.layout;
    const zoom = clampReaderZoomByFlow(settings.zoom, flow);
    if (flow === settings.flow && layout === settings.layout && zoom === settings.zoom) {
        return settings;
    }
    return { ...settings, flow, layout, zoom };
}
