# Star Citizen telemetry schemas

`sc/game/telemetry/v1/*.proto` are unmodified copies from the official
[Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk), release
`sc-5.0.5` (game version: Star Citizen Alpha 5.0.0). They are covered by the
Star Citizen Developer Terms and Licence (`LICENSE`, `NOTICE`), not by the
licence of this repository.

The schemas may change with any game release. When a new SDK comes out, copy
its `crates/sc-telemetry-proto/proto/` over this folder, `LICENSE` and
`NOTICE` too, note the release here, and mirror the changes in
`src/lib/telemetry.ts`.

Nexus App is an independent community project, neither endorsed nor supported
by Roberts Space Industries or Cloud Imperium Games.
