Agy-Daddy Launcher for Linux

1. Install Google Antigravity Desktop.
2. Install using the native package for your distribution:
   - Debian / Ubuntu / Mint:
     sudo apt install ./agy-daddy-launcher-linux.deb
   - Fedora / RHEL / openSUSE:
     sudo dnf install ./agy-daddy-launcher-linux.rpm
   - Arch / Universal (x86_64 AppImage):
     chmod +x agy-daddy-launcher-linux.AppImage
     ./agy-daddy-launcher-linux.AppImage
3. For .deb / .rpm installs, launch from your applications menu or run:
     agy-daddy-launcher
   The first run needs internet access to install @agy-daddy/host and official
   plugins. The launcher reuses Antigravity's built-in Electron runtime and
   requires no separate Node.js or npm installation.

The native tray requires a graphical desktop with tray support and Python 3
with PyGObject and GTK 3 (for example python3-gi and gir1.2-gtk-3.0 on
Debian/Ubuntu).
