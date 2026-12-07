Agy-Daddy Launcher for macOS

1. Install Google Antigravity Desktop.
2. Drag "Agy-Daddy Launcher.app" onto the "Applications" shortcut in this disk image.
3. Open "Agy-Daddy Launcher.app" from Applications.
   The first run needs internet access to install @agy-daddy/host and official
   plugins. The launcher reuses Antigravity's built-in Electron runtime and
   requires no separate Node.js or npm installation.

The disk image bundles a universal (Apple Silicon + Intel) tray helper for
macOS 14 or later. If the installed host requires a different helper version,
it builds the helper locally using Apple Command Line Tools
(xcode-select --install).

This app is ad-hoc signed. If Gatekeeper blocks the first launch, either
right-click the app in Applications and choose Open, or run in Terminal:

    xattr -cr '/Applications/Agy-Daddy Launcher.app'

Finder launch output is written to ~/Library/Logs/agy-daddy/wrapper.log.
To see startup output directly in Terminal, run:

    '/Applications/Agy-Daddy Launcher.app/Contents/MacOS/agy-daddy-launcher' --terminal
