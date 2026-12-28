import fs from 'node:fs';
import path from 'node:path';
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

let cachedIcoBase64: string | null = null;
function getEmbeddedIcoBase64(): string {
  if (cachedIcoBase64 !== null) return cachedIcoBase64;
  try {
    const icoPath = path.join(process.cwd(), 'public', 'favicon.ico');
    const buf = fs.readFileSync(icoPath);
    cachedIcoBase64 = buf.toString('base64');
  } catch {
    cachedIcoBase64 = '';
  }
  return cachedIcoBase64;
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
      `ICON_URL="${pngIconUrl}"`,
      'APP_DIR="$HOME/Applications/263smartbooks.app"',
      'mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"',
      'curl -fsSL "$ICON_URL" -o "$APP_DIR/Contents/Resources/appicon.png" >/dev/null 2>&1 || true',
      'cat > "$APP_DIR/Contents/Info.plist" <<EOF',
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict>',
      '<key>CFBundleName</key><string>263smartbooks</string>',
      '<key>CFBundleDisplayName</key><string>263smartbooks</string>',
      '<key>CFBundleIdentifier</key><string>zw.co.263smartbooks.desktop</string>',
      '<key>CFBundleExecutable</key><string>launch</string>',
      '<key>CFBundleIconFile</key><string>appicon</string>',
      '<key>CFBundlePackageType</key><string>APPL</string>',
      '</dict></plist>',
      'EOF',
      'cat > "$APP_DIR/Contents/MacOS/launch" <<EOF',
      '#!/bin/bash',
      `if [ -d "/Applications/Google Chrome.app" ]; then open -na "Google Chrome" --args --app="${appUrl}";`,
      `elif [ -d "/Applications/Microsoft Edge.app" ]; then open -na "Microsoft Edge" --args --app="${appUrl}";`,
      `else open "${appUrl}"; fi`,
      'EOF',
      'chmod +x "$APP_DIR/Contents/MacOS/launch"',
      'ln -sfn "$APP_DIR" "$HOME/Desktop/263smartbooks.app"',
      'open "$APP_DIR"',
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
      'mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/192x192/apps" "$HOME/Desktop"',
      `curl -fsSL "${pngIconUrl}" -o "$HOME/.local/share/icons/hicolor/192x192/apps/263smartbooks.png" >/dev/null 2>&1 || true`,
      'cat > "$HOME/.local/share/applications/263smartbooks.desktop" <<EOF',
      '[Desktop Entry]',
      'Version=1.0',
      'Name=263smartbooks',
      'Comment=Business Accounting, 263 POS & Inventory',
      `Exec=\${BROWSER:-xdg-open} --app=${appUrl}`,
      'Icon=263smartbooks',
      'Terminal=false',
      'Type=Application',
      'Categories=Office;Finance;',
      'EOF',
      'cp "$HOME/.local/share/applications/263smartbooks.desktop" "$HOME/Desktop/263smartbooks.desktop" 2>/dev/null || true',
      'chmod +x "$HOME/Desktop/263smartbooks.desktop" 2>/dev/null || true',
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

  // Default: Windows standalone Chrome/Edge Desktop + Start Menu shortcut with self-contained 263 .ico payload
  const icoBase64 = getEmbeddedIcoBase64();
  const wrappedB64 = icoBase64.match(/.{1,120}/g) ?? [];

  // Compact PowerShell runner (<1.5KB, safe under cmd.exe 8191-char limit) reading embedded ::SB_ICO payload
  const psScript = [
    "$ErrorActionPreference='SilentlyContinue';",
    "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;",
    "$icoDir=Join-Path $env:LOCALAPPDATA '263smartbooks';",
    "if(!(Test-Path $icoDir)){New-Item -ItemType Directory -Path $icoDir -Force|Out-Null};",
    "$icoPath=Join-Path $icoDir '263smartbooks.ico';",
    "$raw=Get-Content -LiteralPath $env:SB_SELF;",
    "$sIdx=($raw|Select-String '^::SB_ICO_START$').LineNumber;",
    "$eIdx=($raw|Select-String '^::SB_ICO_END$').LineNumber;",
    "if($sIdx -and $eIdx -and $eIdx -gt $sIdx){" +
      "$b64=($raw[$sIdx..($eIdx-2)] -join '').Trim();" +
      "if($b64){[IO.File]::WriteAllBytes($icoPath,[Convert]::FromBase64String($b64))}" +
      "};",
    `if(!(Test-Path $icoPath)){Invoke-WebRequest -UseBasicParsing -Uri '${icoUrl}' -OutFile $icoPath};`,
    "$c=@(\"$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe\",\"${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe\",\"$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe\",\"${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe\",\"$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe\");",
    "$b=$c|Where-Object{Test-Path $_}|Select-Object -First 1;",
    "$ws=New-Object -ComObject WScript.Shell;",
    "$desk=[Environment]::GetFolderPath('Desktop');",
    "$menu=Join-Path ([Environment]::GetFolderPath('Programs')) '263smartbooks';",
    "if(!(Test-Path $menu)){New-Item -ItemType Directory -Path $menu -Force|Out-Null};",
    "foreach($lnk in @((Join-Path $desk '263smartbooks.lnk'),(Join-Path $menu '263smartbooks.lnk'))){" +
      "$s=$ws.CreateShortcut($lnk);" +
      `if($b){$s.TargetPath=$b;$s.Arguments='--app=${appUrl}'}else{$s.TargetPath='${appUrl}'};` +
      "if(Test-Path $icoPath){$s.IconLocation=\"$icoPath,0\"}elseif($b){$s.IconLocation=\"$b,0\"};" +
      "$s.Description='263smartbooks - Business Accounting, POS & Inventory';$s.Save()};",
    "if(Test-Path \"$env:SystemRoot\\System32\\ie4uinit.exe\"){Start-Process \"$env:SystemRoot\\System32\\ie4uinit.exe\" '-show' -WindowStyle Hidden};",
    `if($b){Start-Process $b '--app=${appUrl}'}else{Start-Process '${appUrl}'};`,
  ].join('');

  const psEncoded = Buffer.from(psScript, 'utf16le').toString('base64');

  const cmd = [
    '@echo off',
    'title Installing 263smartbooks Desktop App...',
    'echo Installing 263smartbooks shortcut with 263 logo on Desktop & Start Menu...',
    'set "SB_SELF=%~f0"',
    `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${psEncoded}`,
    'exit /b 0',
    '::SB_ICO_START',
    ...wrappedB64,
    '::SB_ICO_END',
    '',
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
