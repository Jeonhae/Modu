import moduIcon from "../../src-tauri/app-icon.png";

interface ModuLogoProps {
    className?: string;
    size?: number;
    alt?: string;
}

/** The official Modu mark, sourced from the single tracked app-icon.png. */
export function ModuLogo({ className, size = 32, alt = "Modu" }: ModuLogoProps) {
    return (
        <img
            src={moduIcon}
            width={size}
            height={size}
            alt={alt}
            className={className}
            draggable={false}
        />
    );
}

export default ModuLogo;
