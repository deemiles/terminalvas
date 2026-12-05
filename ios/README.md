# Terminalvas for iPhone

Controls Terminalvas on a Mac: every terminal live, typing, new terminals, Claude's questions, tasks, git.
Protocol: `../remote/PROTOCOL.md`.

## Build

```sh
brew install xcodegen
cd ios && xcodegen generate          # TerminalvasRemote.xcodeproj from project.yml
xcodebuild -project TerminalvasRemote.xcodeproj -scheme Terminalvas \
  -destination 'generic/platform=iOS Simulator' -clonedSourcePackagesDirPath build/packages \
  -derivedDataPath build/dd CODE_SIGNING_ALLOWED=NO build
```

SwiftTerm is pinned to 1.18.0: 1.19 adds a build tool plugin that Xcode has to be told to trust in its UI.
The first build needs the Metal toolchain: `xcodebuild -downloadComponent MetalToolchain`.

## Try it in the simulator

Debug builds pair from the environment and can run a scripted walk (create a terminal, open it, type):

```sh
SIMCTL_CHILD_TERMINALVAS_PAIR_URL='terminalvas://pair?d=…' SIMCTL_CHILD_TERMINALVAS_DEMO=1 \
  xcrun simctl launch booted dev.terminalvas.remote
```

The link comes from the Mac: phone icon in the top bar → **Pair an iPhone** (`window.api.remote.pair()`).

## On a real iPhone

Sign in to Xcode with the developer Apple ID (team 7UXYZ6MY8P) so automatic signing can make a
development certificate, then run on the device or archive for TestFlight.
