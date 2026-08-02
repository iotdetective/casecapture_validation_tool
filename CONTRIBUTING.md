# Contributing

Thank you for helping improve CaseCapture Package Validator.

## Before contributing

Please search existing issues and pull requests before opening a new one. For substantial behavior or package-format changes, open a feature request first so the design and evidentiary implications can be discussed.

## Development principles

Changes should preserve these project goals:

- offline operation;
- no required installation or executable;
- no external network dependency;
- no telemetry or analytics;
- direct operation from a local `index.html` file;
- deterministic SHA-256 verification of raw artifact bytes;
- clear distinction between passing, warning, failing, and unable-to-validate results;
- safe treatment of all package contents as untrusted data; and
- plain-language reports suitable for technical and nontechnical review.

## Testing changes

Test at minimum with synthetic packages representing:

1. a known-good supported package;
2. a modified listed artifact;
3. a missing listed artifact;
4. an unexpected ZIP entry;
5. an incorrect companion ZIP checksum;
6. a malformed `manifest.json`;
7. a duplicate ZIP path;
8. an unsafe path such as `../example.txt`;
9. an unsupported or encrypted entry; and
10. a package created with an unsupported manifest version.

Test in current versions of Chrome, Edge, and Firefox when the change affects browser APIs or ZIP processing.

Never use or commit a real investigative evidence package. Test files must be synthetic and free of personal, confidential, case-related, or restricted information.

## Pull requests

A pull request should:

- explain the problem and proposed solution;
- identify compatibility or evidentiary implications;
- describe testing performed;
- avoid unrelated formatting or refactoring changes;
- update the README or other documentation when behavior changes; and
- add an entry to `CHANGELOG.md` for user-visible changes.

## Coding style

- Use clear, descriptive JavaScript names.
- Prefer small functions with explicit inputs and outputs.
- Avoid external dependencies unless they are necessary and reviewed.
- Escape all untrusted values written into HTML reports.
- Hash raw bytes rather than decoded and re-encoded text.
- Do not automatically open or execute captured content.
- Keep accessibility in mind; do not convey status through color alone.

## Security-sensitive contributions

Do not open a public pull request that exposes an uncorrected vulnerability. Follow [SECURITY.md](SECURITY.md).

## License

By submitting a contribution, you agree that it may be distributed under the repository's existing license.
