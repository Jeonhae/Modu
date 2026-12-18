function assertNewRelease(releases, tag) {
    if (releases.some((release) => release.tag_name === tag)) {
        throw new Error(`A release or draft for ${tag} already exists. Stop and follow the release recovery procedure; do not start another release.`);
    }
}

const REQUIRED_ANDROID_APK_PATTERNS = [
    { label: 'arm64 APK', test: (name) => /arm64.*\.apk$/i.test(name) },
    { label: 'armeabi/arm 32-bit APK', test: (name) => /(?:^|[-_])arm(?:eabi-v7a)?-release\.apk$|armeabi.*\.apk$/i.test(name) },
    { label: 'x86_64 APK', test: (name) => /x86_64.*\.apk$/i.test(name) },
    { label: 'x86 APK', test: (name) => /(?:^|[-_])x86-release\.apk$/i.test(name) },
];

const REQUIRED_RELEASE_CHECKS = [
    { label: 'Linux .deb', test: (name) => /\.deb$/i.test(name) },
    { label: 'Linux .AppImage', test: (name) => /\.AppImage$/i.test(name) },
    { label: 'macOS Intel .dmg', test: (name) => /(x64|x86_64).*\.dmg$/i.test(name) },
    { label: 'macOS Apple Silicon .dmg', test: (name) => /aarch64.*\.dmg$/i.test(name) },
    { label: 'Windows NSIS .exe', test: (name) => /-setup\.exe$/i.test(name) },
    { label: 'Windows .msi', test: (name) => /\.msi$/i.test(name) },
    ...REQUIRED_ANDROID_APK_PATTERNS,
    { label: 'Android .aab bundle', test: (name) => /\.aab$/i.test(name) },
];

function assertAndroidReleaseFiles(fileNames) {
    const missing = [...REQUIRED_ANDROID_APK_PATTERNS, { label: 'Android .aab bundle', test: (n) => /\.aab$/i.test(n) }]
        .filter((rule) => !fileNames.some((name) => rule.test(name)))
        .map((rule) => rule.label);
    if (missing.length > 0) {
        throw new Error(`Missing required Android release outputs: ${missing.join(', ')}`);
    }
}

function assertReleaseAssets(assetNames) {
    const missing = REQUIRED_RELEASE_CHECKS
        .filter((rule) => !assetNames.some((name) => rule.test(name)))
        .map((rule) => rule.label);
    if (missing.length > 0) {
        throw new Error(`Missing uploaded release assets before publishing: ${missing.join(', ')}`);
    }
}

module.exports = {
    assertNewRelease,
    assertAndroidReleaseFiles,
    assertReleaseAssets,
};
