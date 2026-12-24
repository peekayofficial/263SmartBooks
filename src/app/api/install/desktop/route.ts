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
  const os = (req.nextUrl.searchParams.get('os') || 'windows').toLowerCase();
  const appUrl = `${resolveSafeOrigin(req)}/`;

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
      'mkdir -p "$HOME/.local/share/applications"',
      'cat > "$HOME/.local/share/applications/263smartbooks.desktop" <<EOF',
      '[Desktop Entry]',
      'Version=1.0',
      'Name=263smartbooks',
      'Comment=Business Accounting, 263 POS & Inventory',
      'Exec=${BROWSER:-xdg-open} --app=' + appUrl,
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

  // Default: Windows standalone Chrome/Edge PWA-style Desktop shortcut & launcher (.cmd)
  const cmd = [
    '@echo off',
    'setlocal',
    `set "APP_URL=${appUrl}"`,
    'set "BROWSER="',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if defined BROWSER (',
    '  powershell -NoProfile -Command "$ws=New-Object -ComObject WScript.Shell; $d=[Environment]::GetFolderPath(\'Desktop\'); $s=$ws.CreateShortcut(\"$d\\263smartbooks.lnk\"); $s.TargetPath=\'%BROWSER%\'; $s.Arguments=\'--app=' + appUrl + '\'; $s.IconLocation=\'%BROWSER%,0\'; $s.Description=\'263smartbooks Partner & POS Suite\'; $s.Save()"',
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
