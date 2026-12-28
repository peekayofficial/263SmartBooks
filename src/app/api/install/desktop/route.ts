import { NextRequest, NextResponse } from 'next/server';

function resolveSafeOrigin(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  const candidate = host ? `${proto}://${host}` : req.nextUrl.origin;
  if (/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(candidate)) {
    return candidate;
  }
  return 'https://www.263smartbooks.co.zw';
}

export async function GET(req: NextRequest) {
  const origin = resolveSafeOrigin(req);
  const appUrl = `${origin}/`;
  const icoUrl = `${origin}/favicon.ico`;
  const pngIconUrl = `${origin}/icons/icon-192.png`;

  const os = (req.nextUrl.searchParams.get('os') || 'windows').toLowerCase();

  if (os === 'mac') {
    const script = [
      '#!/bin/bash',
      `APP_URL="${appUrl}"`,
      'if [ -d "/Applications/Google Chrome.app" ]; then',
      '  open -na "Google Chrome" --args --app="$APP_URL"',
      'elif [ -d "/Applications/Microsoft Edge.app" ]; then',
      '  open -na "Microsoft Edge" --args --app="$APP_URL"',
      'else',
      '  open "$APP_URL"',
      'fi',
      '',
    ].join('\n');

    return new NextResponse(script, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="Install-263smartbooks.command"',
        'Cache-Control': 'no-store',
      },
    });
  }

  if (os === 'linux') {
    const script = [
      '#!/usr/bin/env bash',
      `APP_URL="${appUrl}"`,
      'BROWSER=""',
      'for b in google-chrome chromium chromium-browser microsoft-edge; do',
      '  if command -v "$b" >/dev/null 2>&1; then BROWSER="$b"; break; fi',
      'done',
      'mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/192x192/apps"',
      `curl -fsSL "${pngIconUrl}" -o "$HOME/.local/share/icons/hicolor/192x192/apps/263smartbooks.png" >/dev/null 2>&1 || true`,
      'cat > "$HOME/.local/share/applications/263smartbooks.desktop" <<EOF',
      '[Desktop Entry]',
      'Version=1.0',
      'Name=263smartbooks',
      'Comment=Business Accounting, 263 POS & Inventory',
      'Exec=${BROWSER:-xdg-open} --app=' + appUrl,
      'Icon=263smartbooks',
      'Terminal=false',
      'Type=Application',
      'Categories=Office;Finance;',
      'EOF',
      'if [ -n "$BROWSER" ]; then "$BROWSER" --app="$APP_URL" >/dev/null 2>&1 & else xdg-open "$APP_URL" >/dev/null 2>&1 & fi',
      '',
    ].join('\n');

    return new NextResponse(script, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="Install-263smartbooks.sh"',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Default: Windows standalone Chrome/Edge PWA-style Desktop shortcut & launcher (.cmd) with real 263 logo .ico
  const cmd = [
    '@echo off',
    'setlocal',
    `set "APP_URL=${appUrl}"`,
    `set "ICO_URL=${icoUrl}"`,
    'set "ICO_DIR=%LocalAppData%\\263smartbooks"',
    'set "ICO_PATH=%ICO_DIR%\\263smartbooks.ico"',
    'if not exist "%ICO_DIR%" mkdir "%ICO_DIR%"',
    'powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Uri \'%ICO_URL%\' -OutFile \'%ICO_PATH%\' } catch {}"',
    'set "BROWSER="',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if defined BROWSER (',
    '  powershell -NoProfile -Command "$ws=New-Object -ComObject WScript.Shell; $d=[Environment]::GetFolderPath(\'Desktop\'); $s=$ws.CreateShortcut(\"$d\\263smartbooks.lnk\"); $s.TargetPath=\'%BROWSER%\'; $s.Arguments=\'--app=' + appUrl + '\'; $icon=if(Test-Path \'%ICO_PATH%\'){\'%ICO_PATH%,0\'}else{\'%BROWSER%,0\'}; $s.IconLocation=$icon; $s.Description=\'263smartbooks Partner & POS Suite\'; $s.Save()"',
    '  start "" "%BROWSER%" --app=%APP_URL%',
    ') else (',
    '  start "" "%APP_URL%"',
    ')',
    'exit /b',
  ].join('\r\n');

  return new NextResponse(cmd, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="Install-263smartbooks.cmd"',
      'Cache-Control': 'no-store',
    },
  });
}
