# Arch Linux package

`PKGBUILD` installs the prebuilt Linux x86_64 release of Modu.
Nothing is compiled: it downloads the release .deb from GitHub, checks its SHA-256 and
unpacks it.

```bash
git clone https://github.com/Jeonhae/Modu.git
cd Modu/packaging/arch
makepkg -si
```

To publish it to the AUR as `modu-bin` once an account exists: copy `PKGBUILD`
and `.SRCINFO` into the AUR git repository for `modu-bin`. On each new release,
change `pkgver` and the checksums together, run `makepkg -g` for the new
sums, then regenerate `.SRCINFO` with `makepkg --printsrcinfo > .SRCINFO`.
