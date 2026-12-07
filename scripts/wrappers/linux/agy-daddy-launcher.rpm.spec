%global __os_install_post %{nil}

Name:           agy-daddy-launcher
Version:        %{_version}
Release:        %{_release}
Summary:        Agy-Daddy Launcher for Google Antigravity
License:        MIT
URL:            https://github.com/agy-daddy/agy-daddy
BuildArch:      noarch

%description
Lightweight launcher that installs and starts Agy-Daddy using
Google Antigravity's built-in Electron runtime.

%install
rm -rf %{buildroot}
install -d -m 0755 %{buildroot}/usr/lib/agy-daddy-launcher
install -d -m 0755 %{buildroot}/usr/bin
install -d -m 0755 %{buildroot}/usr/share/applications
install -d -m 0755 %{buildroot}/usr/share/icons/hicolor/256x256/apps

install -m 0755 "%{_sourcedir}/launch.sh" %{buildroot}/usr/lib/agy-daddy-launcher/launch.sh
install -m 0755 "%{_sourcedir}/install.sh" %{buildroot}/usr/lib/agy-daddy-launcher/install.sh
install -m 0644 "%{_sourcedir}/README.txt" %{buildroot}/usr/lib/agy-daddy-launcher/README.txt
install -m 0755 "%{_sourcedir}/agy-daddy-launcher" %{buildroot}/usr/bin/agy-daddy-launcher
install -m 0644 "%{_sourcedir}/agy-daddy-launcher.desktop" %{buildroot}/usr/share/applications/agy-daddy-launcher.desktop
install -m 0644 "%{_sourcedir}/agy-daddy-launcher.png" %{buildroot}/usr/share/icons/hicolor/256x256/apps/agy-daddy-launcher.png

%files
/usr/lib/agy-daddy-launcher/launch.sh
/usr/lib/agy-daddy-launcher/install.sh
/usr/lib/agy-daddy-launcher/README.txt
/usr/bin/agy-daddy-launcher
/usr/share/applications/agy-daddy-launcher.desktop
/usr/share/icons/hicolor/256x256/apps/agy-daddy-launcher.png
