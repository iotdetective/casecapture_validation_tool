# Release Checklist

## Code and testing

- [ ] Version number updated in the interface and source
- [ ] Known-good package passes
- [ ] Modified artifact fails
- [ ] Missing artifact fails
- [ ] Incorrect companion checksum fails
- [ ] Malformed manifest is rejected
- [ ] Duplicate and unsafe ZIP paths are rejected
- [ ] HTML and JSON reports save correctly
- [ ] Tested in current Chrome, Edge, and Firefox
- [ ] Confirmed that the validator makes no external network request

## Documentation

- [ ] README compatibility section updated
- [ ] CHANGELOG updated
- [ ] SECURITY supported-version table updated when necessary
- [ ] Release notes describe new features, fixes, limitations, and compatibility

## Release artifacts

- [ ] Clean release folder created
- [ ] Source files reviewed
- [ ] Release ZIP created
- [ ] SHA-256 calculated for the release ZIP
- [ ] Checksum file created
- [ ] ZIP extracted and tested after packaging
- [ ] Git tag matches the application version
- [ ] GitHub release created from the matching tag
- [ ] Release ZIP and checksum uploaded to GitHub Releases
