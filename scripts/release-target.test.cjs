const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    assertNewRelease,
    assertAndroidReleaseFiles,
    assertReleaseAssets,
} = require('./release-target.cjs');

test('allows a tag with no existing release', () => {
    assert.doesNotThrow(() => assertNewRelease([{ tag_name: 'v1.6.0', draft: false }], 'v1.6.1'));
});

for (const draft of [false, true]) {
    test(`refuses an existing ${draft ? 'draft' : 'published'} release`, () => {
        assert.throws(() => assertNewRelease([{ tag_name: 'v1.6.1', draft }], 'v1.6.1'), /already exists/);
    });
}

const fullAssets = [
    'Modu_1.6.2_amd64.deb',
    'Modu_1.6.2_amd64.AppImage',
    'Modu_1.6.2_x64.dmg',
    'Modu_1.6.2_aarch64.dmg',
    'Modu_1.6.2_x64-setup.exe',
    'Modu_1.6.2_x64_en-US.msi',
    'app-arm64-release.apk',
    'app-arm-release.apk',
    'app-x86_64-release.apk',
    'app-x86-release.apk',
    'app-universal-release.aab',
];

test('accepts complete release asset upload set and rejects any missing asset', () => {
    assert.doesNotThrow(() => assertReleaseAssets(fullAssets));
    for (const omitted of fullAssets) {
        assert.throws(
            () => assertReleaseAssets(fullAssets.filter((name) => name !== omitted)),
            /Missing uploaded release assets/,
            `omitting ${omitted} must fail pre-publish verification`,
        );
    }
});

test('android verification requires all 4 ABI APKs plus .aab bundle', () => {
    const androidFiles = [
        'app-arm64-release.apk',
        'app-arm-release.apk',
        'app-x86_64-release.apk',
        'app-x86-release.apk',
        'app-release.aab',
    ];
    assert.doesNotThrow(() => assertAndroidReleaseFiles(androidFiles));
    for (const omitted of androidFiles) {
        assert.throws(
            () => assertAndroidReleaseFiles(androidFiles.filter((name) => name !== omitted)),
            /Missing required Android release outputs/,
            `omitting ${omitted} must fail Android artifact gate`,
        );
    }
});
