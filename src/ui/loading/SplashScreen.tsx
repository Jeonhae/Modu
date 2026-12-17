import { useEffect, useState } from "react";
import { cn } from "../../core/lib/utils";
import moduIcon from "../../../src-tauri/app-icon.png";

export interface SplashScreenProps {
    isReady?: boolean;
    onFinish?: () => void;
    message?: string;
}

export function SplashScreen({ isReady = false, onFinish, message = "Loading Modu…" }: SplashScreenProps) {
    const [visible, setVisible] = useState(true);
    const [fadeOut, setFadeOut] = useState(false);

    useEffect(() => {
        if (isReady) {
            setFadeOut(true);
            const timer = setTimeout(() => {
                setVisible(false);
                onFinish?.();
            }, 300);
            return () => clearTimeout(timer);
        }
    }, [isReady, onFinish]);

    if (!visible) return null;

    return (
        <div
            className={cn(
                "fixed inset-0 z-[calc(var(--z-tooltip)+100)] flex flex-col items-center justify-center bg-[var(--color-background)] text-[color:var(--color-text-primary)] select-none",
                "transition-opacity duration-300 ease-out",
                fadeOut ? "opacity-0 pointer-events-none" : "opacity-100"
            )}
            aria-label="Modu Splash Screen"
        >
            <div className="flex flex-col items-center gap-6 px-6 text-center animate-fade-in">
                <div className="relative flex h-20 w-20 items-center justify-center bg-[var(--color-surface)] border border-[var(--color-border)]">
                    <img src={moduIcon} alt="Modu" className="h-14 w-14" draggable={false} />
                </div>

                {/* Typography */}
                <div className="flex flex-col items-center gap-1.5">
                    <h1 className="font-sans text-xl font-light text-[color:var(--color-text-primary)]">
                        Modu · 墨读
                    </h1>
                    <p className="text-[11px] text-[color:var(--color-text-secondary)]">
                        Local-First Knowledge & Reader
                    </p>
                </div>

                {/* Subtle Monochrome Loading Line */}
                <div className="mt-4 flex flex-col items-center gap-2">
                    <div className="h-0.5 w-28 overflow-hidden bg-[var(--color-border)]">
                        <div className="h-full w-full bg-[var(--color-accent)] animate-pulse" />
                    </div>
                    {message ? (
                        <span className="text-[11px] text-[color:var(--color-text-secondary)] font-mono">
                            {message}
                        </span>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
