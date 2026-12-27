# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [2.1.4](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.1.3...@simplysf/simply-data-core@2.1.4) (2026-12-27)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.1.3](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.1.2...@simplysf/simply-data-core@2.1.3) (2026-12-27)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.1.2](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.1.1...@simplysf/simply-data-core@2.1.2) (2026-12-27)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.1.1](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.1.0...@simplysf/simply-data-core@2.1.1) (2026-12-26)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.1.0](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.0.2...@simplysf/simply-data-core@2.1.0) (2026-12-24)

### Features

- import a CSV file by its path, and move readCsvRecords to simply-core ([#377](https://github.com/SimplySF/simply-plugins-core/issues/377)) ([84dc08b](https://github.com/SimplySF/simply-plugins-core/commit/84dc08bfac38ad6d570f086837051d29e563f8c4))

## [2.0.2](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.0.1...@simplysf/simply-data-core@2.0.2) (2026-12-24)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.0.1](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@2.0.0...@simplysf/simply-data-core@2.0.1) (2026-12-24)

**Note:** Version bump only for package @simplysf/simply-data-core

## [2.0.0](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@1.0.4...@simplysf/simply-data-core@2.0.0) (2026-12-24)

### ⚠ BREAKING CHANGES

- **simply-data-core:** over REST, blank values are sent to Salesforce instead
  of being left out, so they can clear fields. toRestRecord changes in the
  same way. To leave a field alone, omit its key or use a Bulk API.

### Features

- **simply-data-core:** take JavaScript values in importRecords ([#374](https://github.com/SimplySF/simply-plugins-core/issues/374)) ([5e36cf4](https://github.com/SimplySF/simply-plugins-core/commit/5e36cf4f9c9f5554c70dfd061ece58a6dfb11ba5))

## [1.0.4](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@1.0.3...@simplysf/simply-data-core@1.0.4) (2026-12-24)

**Note:** Version bump only for package @simplysf/simply-data-core

## [1.0.3](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@1.0.2...@simplysf/simply-data-core@1.0.3) (2026-12-24)

### Bug Fixes

- **simply-data-core:** clear the field for a null over Bulk API v1 ([#371](https://github.com/SimplySF/simply-plugins-core/issues/371)) ([238089f](https://github.com/SimplySF/simply-plugins-core/commit/238089f7f0b4694d236f0b3eba5280fe668c06d9))

## [1.0.2](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@1.0.1...@simplysf/simply-data-core@1.0.2) (2026-12-24)

### Bug Fixes

- return every row and column from the query and import functions ([#369](https://github.com/SimplySF/simply-plugins-core/issues/369)) ([105d823](https://github.com/SimplySF/simply-plugins-core/commit/105d8235548a67fb5a52fe0cc6f1f93f575a2063))

## [1.0.1](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@1.0.0...@simplysf/simply-data-core@1.0.1) (2026-12-24)

**Note:** Version bump only for package @simplysf/simply-data-core

## [1.0.0](https://github.com/SimplySF/simply-plugins-core/compare/@simplysf/simply-data-core@0.4.5...@simplysf/simply-data-core@1.0.0) (2026-12-24)

### Features

- move every package to a 1.0.0 baseline ([#367](https://github.com/SimplySF/simply-plugins-core/issues/367)) ([35916eb](https://github.com/SimplySF/simply-plugins-core/commit/35916ebd7c4dbafe4ce9677bd3b45919d46305be)), closes [#38](https://github.com/SimplySF/simply-plugins-core/issues/38) [#38](https://github.com/SimplySF/simply-plugins-core/issues/38) [#38](https://github.com/SimplySF/simply-plugins-core/issues/38)

## [0.4.5](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.4.4...%40simplysf%2Fsimply-data-core%400.4.5) (2026-12-22)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.4.4](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.4.3...%40simplysf%2Fsimply-data-core%400.4.4) (2026-12-21)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.4.3](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.4.2...%40simplysf%2Fsimply-data-core%400.4.3) (2026-12-21)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.4.2](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.4.1...%40simplysf%2Fsimply-data-core%400.4.2) (2026-12-21)

### Bug Fixes

- **deps:** bump csv-parse from 7.0.2 to 7.0.3 ([#353](https://github.com/SimplySF/simply-plugins-core/issues/353)) ([93680e1](https://github.com/SimplySF/simply-plugins-core/commit/93680e1e48c0a9f5989a65a0f48d0ac975941b16))

## [0.4.1](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.4.0...%40simplysf%2Fsimply-data-core%400.4.1) (2026-12-09)

**Note:** Version bump only for package @simplysf/simply-data-core

# [0.4.0](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.27...%40simplysf%2Fsimply-data-core%400.4.0) (2026-12-09)

### Features

- **simply-data-core:** import and export records with a choice of API ([#329](https://github.com/SimplySF/simply-plugins-core/issues/329)) ([d33de09](https://github.com/SimplySF/simply-plugins-core/commit/d33de096cb72e7c5d86e261a36604850927eb5b9))

## [0.3.27](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.26...%40simplysf%2Fsimply-data-core%400.3.27) (2026-12-07)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.26](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.25...%40simplysf%2Fsimply-data-core%400.3.26) (2026-12-04)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.25](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.24...%40simplysf%2Fsimply-data-core%400.3.25) (2026-12-03)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.24](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.23...%40simplysf%2Fsimply-data-core%400.3.24) (2026-12-02)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.23](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.22...%40simplysf%2Fsimply-data-core%400.3.23) (2026-12-01)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.22](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.21...%40simplysf%2Fsimply-data-core%400.3.22) (2026-11-30)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.21](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.20...%40simplysf%2Fsimply-data-core%400.3.21) (2026-11-29)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.20](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.19...%40simplysf%2Fsimply-data-core%400.3.20) (2026-11-18)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.19](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.18...%40simplysf%2Fsimply-data-core%400.3.19) (2026-11-16)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.18](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.17...%40simplysf%2Fsimply-data-core%400.3.18) (2026-11-13)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.17](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.16...%40simplysf%2Fsimply-data-core%400.3.17) (2026-11-12)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.16](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.15...%40simplysf%2Fsimply-data-core%400.3.16) (2026-11-10)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.15](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.14...%40simplysf%2Fsimply-data-core%400.3.15) (2026-11-08)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.14](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.13...%40simplysf%2Fsimply-data-core%400.3.14) (2026-11-08)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.13](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.12...%40simplysf%2Fsimply-data-core%400.3.13) (2026-11-02)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.12](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.11...%40simplysf%2Fsimply-data-core%400.3.12) (2026-10-28)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.11](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.10...%40simplysf%2Fsimply-data-core%400.3.11) (2026-10-13)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.10](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.9...%40simplysf%2Fsimply-data-core%400.3.10) (2026-09-28)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.9](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.8...%40simplysf%2Fsimply-data-core%400.3.9) (2026-09-28)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.8](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.7...%40simplysf%2Fsimply-data-core%400.3.8) (2026-09-28)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.7](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.6...%40simplysf%2Fsimply-data-core%400.3.7) (2026-09-22)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.6](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.5...%40simplysf%2Fsimply-data-core%400.3.6) (2026-09-18)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.5](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.4...%40simplysf%2Fsimply-data-core%400.3.5) (2026-09-15)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.4](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.3...%40simplysf%2Fsimply-data-core%400.3.4) (2026-09-11)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.3](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.2...%40simplysf%2Fsimply-data-core%400.3.3) (2026-09-09)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.2](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.1...%40simplysf%2Fsimply-data-core%400.3.2) (2026-09-09)

**Note:** Version bump only for package @simplysf/simply-data-core

## [0.3.1](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.3.0...%40simplysf%2Fsimply-data-core%400.3.1) (2026-09-06)

**Note:** Version bump only for package @simplysf/simply-data-core

# [0.3.0](https://github.com/SimplySF/simply-plugins-core/compare/%40simplysf%2Fsimply-data-core%400.2.0...%40simplysf%2Fsimply-data-core%400.3.0) (2026-09-03)

### Features

- add Content Note bulk upload to simply-core and simply-data-core ([#181](https://github.com/SimplySF/simply-plugins-core/issues/181)) ([2696820](https://github.com/SimplySF/simply-plugins-core/commit/2696820b2d45258f077e3abfbf5553950bb2a6cf))

# 0.2.0 (2026-09-02)

### Features

- add simply-data-core ([#176](https://github.com/SimplySF/simply-plugins-core/issues/176)) ([70f8c9c](https://github.com/SimplySF/simply-plugins-core/commit/70f8c9c4cef84c787d5778e4ad864ab28a707a67))
