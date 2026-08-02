# Changelog

All notable changes to CaseCapture Package Validator will be documented in this file.

The project uses semantic-style version numbers where practical:

- **Major**: incompatible package-format or application changes
- **Minor**: backward-compatible features
- **Patch**: backward-compatible fixes and documentation updates

## [Unreleased]

### Added

### Changed

### Fixed

### Security

## [0.1.0] - 2026-08-01

### Added

- Initial static offline HTML and JavaScript validator.
- Complete evidence-ZIP SHA-256 calculation.
- Optional companion `.zip.sha256.txt` verification.
- ZIP central-directory, duplicate-path, unsafe-path, encryption, compression, and CRC checks.
- Root-level `manifest.json` validation.
- Support for CaseCapture OSINT 0.5.1 manifest version 3.
- Manifest-before-integrity SHA-256 verification.
- Per-artifact presence and SHA-256 verification.
- Missing, modified, invalid, and unexpected artifact reporting.
- HTML and JSON validation-report export.
- Content Security Policy intended to prevent network connections.
