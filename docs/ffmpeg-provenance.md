# Bundled FFmpeg provenance

Pica Pica preview installers bundle the `ffmpeg` and `ffprobe` command-line executables as separate processes. They are not linked into the Pica Pica application.

## Upstream build

- Project: FFmpeg
- Upstream source: <https://github.com/FFmpeg/FFmpeg>
- FFmpeg revision: `9b6c8969e0`
- Build provider: BtbN/FFmpeg-Builds
- Build scripts: <https://github.com/BtbN/FFmpeg-Builds>
- Pinned release identifier: `autobuild-2026-08-12-13-15`
- Release URL: <https://github.com/BtbN/FFmpeg-Builds/releases/tag/autobuild-2026-08-12-13-15>
- Variant: FFmpeg 8.1, x86-64, static LGPL build

The FFmpeg project links BtbN as a Windows binary provider from its official download page. Pica Pica nevertheless treats the archive as untrusted input and verifies the pinned SHA-256 digest before extraction.

## Verified archives

| Platform | Archive | SHA-256 |
| --- | --- | --- |
| Windows x64 | `ffmpeg-n8.1.2-34-g9b6c8969e0-win64-lgpl-8.1.zip` | `2c1363eaf5238c2bf6d1c4815b87fc305d161931ced08748fac634b6580e74e0` |
| Linux x64 | `ffmpeg-n8.1.2-34-g9b6c8969e0-linux64-lgpl-8.1.tar.xz` | `335150643f547f0b50a7878a27f3a55e1be84668bdb7652826fc58e2d8ae5544` |

The workflow fails before extraction when a digest differs. The provider's root-level license, readme and build-information files are copied beside the executables and included in the application resources.

## Licensing

FFmpeg is licensed under LGPL-2.1-or-later unless GPL or non-free optional components are enabled. Pica Pica deliberately uses the provider's LGPL variant and does not select the GPL, shared or non-free archives. FFmpeg remains a separate upstream work and is not covered by Pica Pica's GPL-3.0-or-later copyright.

See <https://ffmpeg.org/legal.html> and the notices bundled beside the executables for the applicable terms and corresponding build/source information.
