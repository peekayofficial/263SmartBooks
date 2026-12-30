'use client';

export interface DiscoveredPrinterCandidate {
  id: string;
  name: string;
  connection: 'BLUETOOTH' | 'NETWORK_IP' | 'USB_SYSTEM';
  address: string;
  suggestedRole: 'POS' | 'A4';
  suggestedPaper: '80mm' | 'A4';
  detail: string;
}

const BT_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
];

interface BleCharacteristicLike {
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithoutResponse?: (v: BufferSource) => Promise<void>;
  writeValue?: (v: BufferSource) => Promise<void>;
}

interface BleDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected?: boolean;
    connect?: () => Promise<{
      getPrimaryServices?: () => Promise<{
        getCharacteristics?: () => Promise<BleCharacteristicLike[]>;
      }[]>;
    }>;
  };
}

let activeBtPrinterName: string | null = null;
let activeBtWriteChar: BleCharacteristicLike | null = null;

export function getActiveBluetoothPrinterName(): string | null {
  return activeBtPrinterName;
}

async function bindBluetoothWriter(device: BleDeviceLike): Promise<boolean> {
  try {
    if (!device.gatt?.connect) return false;
    const server = await device.gatt.connect();
    const services = (await server.getPrimaryServices?.()) ?? [];
    for (const svc of services) {
      const chars = (await svc.getCharacteristics?.()) ?? [];
      for (const ch of chars) {
        if (ch.properties?.writeWithoutResponse || ch.properties?.write) {
          activeBtWriteChar = ch;
          activeBtPrinterName = device.name?.trim() || `Bluetooth Printer (${device.id.slice(0, 6)})`;
          return true;
        }
      }
    }
  } catch {
    // Pairing may complete even if characteristic discovery is deferred
  }
  return false;
}

export async function sendEscPosOverBluetooth(lines: string[]): Promise<boolean> {
  if (!activeBtWriteChar) return false;
  try {
    const encoder = new TextEncoder();
    const init = new Uint8Array([0x1b, 0x40]); // ESC @ initialize
    const cut = new Uint8Array([0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x00]); // feed + partial cut
    const payload = encoder.encode(`${lines.join('\n')}\n`);
    const full = new Uint8Array(init.length + payload.length + cut.length);
    full.set(init, 0);
    full.set(payload, init.length);
    full.set(cut, init.length + payload.length);

    // Send in 100-byte BLE MTU chunks
    for (let i = 0; i < full.length; i += 100) {
      const chunk = full.slice(i, i + 100);
      if (activeBtWriteChar.writeValueWithoutResponse) {
        await activeBtWriteChar.writeValueWithoutResponse(chunk);
      } else if (activeBtWriteChar.writeValue) {
        await activeBtWriteChar.writeValue(chunk);
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function scanBluetoothPrinters(): Promise<{
  supported: boolean;
  printer?: DiscoveredPrinterCandidate;
  pairedWriter?: boolean;
  message: string;
}> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: (string | number)[];
      }) => Promise<BleDeviceLike>;
    };
  };

  if (!nav.bluetooth || typeof nav.bluetooth.requestDevice !== 'function') {
    return {
      supported: false,
      message: 'Bluetooth radio scan is available in Chrome/Edge on Android, Windows, or macOS. Use Wi-Fi IP or System Wireless Print on this device.',
    };
  }

  try {
    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BT_PRINTER_SERVICES,
    });
    const devName = device.name?.trim() || `Bluetooth Printer (${device.id.slice(0, 6)})`;
    const pairedWriter = await bindBluetoothWriter(device);
    return {
      supported: true,
      pairedWriter,
      printer: {
        id: `bt-${device.id}`,
        name: devName,
        connection: 'BLUETOOTH',
        address: `BT:${device.id}`,
        suggestedRole: 'POS',
        suggestedPaper: '80mm',
        detail: pairedWriter ? 'Bluetooth Wireless (Ready to print)' : 'Bluetooth Wireless (Paired)',
      },
      message: `Connected wireless printer "${devName}". Click Connect & Save to use it.`,
    };
  } catch (err) {
    return {
      supported: true,
      message: err instanceof Error ? `Bluetooth scan: ${err.message}` : 'Bluetooth scan cancelled.',
    };
  }
}

export async function scanSerialWirelessPrinter(): Promise<{
  printer?: DiscoveredPrinterCandidate;
  message: string;
}> {
  const nav = navigator as Navigator & {
    serial?: {
      requestPort: () => Promise<{ getInfo: () => { usbVendorId?: number; usbProductId?: number } }>;
    };
  };
  if (!nav.serial || typeof nav.serial.requestPort !== 'function') {
    return { message: 'Serial/COM scanner requires Chrome or Edge on Desktop.' };
  }
  try {
    const port = await nav.serial.requestPort();
    const info = port.getInfo?.() ?? {};
    const vid = info.usbVendorId ? info.usbVendorId.toString(16) : 'COM';
    const pid = info.usbProductId ? info.usbProductId.toString(16) : 'SPP';
    return {
      printer: {
        id: `serial-${vid}-${pid}`,
        name: `Wireless Bluetooth/COM Printer (${vid}:${pid})`,
        connection: 'USB_SYSTEM',
        address: `COM:${vid}:${pid}`,
        suggestedRole: 'POS',
        suggestedPaper: '80mm',
        detail: `Bluetooth SPP / Serial (${vid}:${pid})`,
      },
      message: `Selected serial/Bluetooth printer (${vid}:${pid}). Click Connect & Save.`,
    };
  } catch {
    return { message: 'Serial printer selection cancelled.' };
  }
}

export async function scanUsbPrinters(): Promise<{
  printer?: DiscoveredPrinterCandidate;
  message: string;
}> {
  const nav = navigator as Navigator & {
    usb?: {
      requestDevice: (opts: { filters: Record<string, unknown>[] }) => Promise<{
        productName?: string;
        manufacturerName?: string;
        vendorId: number;
        productId: number;
      }>;
    };
  };
  if (!nav.usb || typeof nav.usb.requestDevice !== 'function') {
    return { message: 'USB/OTG scan requires Chrome or Edge on Android or Desktop.' };
  }
  try {
    const dev = await nav.usb.requestDevice({ filters: [] });
    const label =
      [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') ||
      `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`;
    return {
      printer: {
        id: `usb-${dev.vendorId}-${dev.productId}`,
        name: label,
        connection: 'USB_SYSTEM',
        address: `USB:${dev.vendorId.toString(16)}:${dev.productId.toString(16)}`,
        suggestedRole: 'POS',
        suggestedPaper: '80mm',
        detail: 'USB / OTG Receipt or Office Printer',
      },
      message: `Detected "${label}". Click Connect & Save.`,
    };
  } catch {
    return { message: 'USB chooser cancelled.' };
  }
}

async function probeHostEndpoint(host: string, port: string): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 650);
  try {
    await fetch(`http://${host}:${port}/`, { mode: 'no-cors', signal: ctrl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function scanNearbyWifiPrinters(params: {
  subnet?: string;
  manualIp?: string;
  port?: '9100' | '631' | '80';
}): Promise<{
  found: DiscoveredPrinterCandidate[];
  note: string;
}> {
  const port = params.port ?? '9100';
  const subnet = (params.subnet || '192.168.1').trim();
  const manual = (params.manualIp || '').trim();
  const found: DiscoveredPrinterCandidate[] = [];

  if (manual) {
    const alive = await probeHostEndpoint(manual, port);
    found.push({
      id: `wifi-${manual}-${port}`,
      name: `Wireless Printer (${manual})`,
      connection: 'NETWORK_IP',
      address: `${manual}:${port}`,
      suggestedRole: port === '9100' ? 'POS' : 'A4',
      suggestedPaper: port === '9100' ? '80mm' : 'A4',
      detail: alive
        ? `Wi-Fi / LAN Online (${manual}:${port})`
        : `Wi-Fi / LAN Endpoint (${manual}:${port})`,
    });
    return {
      found,
      note: `Ready to connect wireless printer at ${manual}:${port}.`,
    };
  }

  // Probe common mDNS AirPrint/IPP hostnames + common printer subnet IPs
  const mdnsHosts = [
    { host: 'epson.local', label: 'Epson Wi-Fi Printer (epson.local)' },
    { host: 'hp.local', label: 'HP Wireless Printer (hp.local)' },
    { host: 'canon.local', label: 'Canon Wi-Fi Printer (canon.local)' },
    { host: 'brother.local', label: 'Brother Wi-Fi Printer (brother.local)' },
    { host: 'xprinter.local', label: 'Xprinter Wi-Fi (xprinter.local)' },
  ];
  const commonIps = [100, 101, 102, 105, 110, 150, 180, 200, 201, 202, 220, 250].map(
    (s) => `${subnet}.${s}`
  );

  await Promise.all([
    ...mdnsHosts.map(async (m) => {
      if (await probeHostEndpoint(m.host, port)) {
        found.push({
          id: `wifi-${m.host}-${port}`,
          name: m.label,
          connection: 'NETWORK_IP',
          address: `${m.host}:${port}`,
          suggestedRole: port === '9100' ? 'POS' : 'A4',
          suggestedPaper: port === '9100' ? '80mm' : 'A4',
          detail: `mDNS Wireless (${m.host}:${port})`,
        });
      }
    }),
    ...commonIps.map(async (ip) => {
      if (await probeHostEndpoint(ip, port)) {
        found.push({
          id: `wifi-${ip}-${port}`,
          name: `Wi-Fi Printer (${ip})`,
          connection: 'NETWORK_IP',
          address: `${ip}:${port}`,
          suggestedRole: port === '9100' ? 'POS' : 'A4',
          suggestedPaper: port === '9100' ? '80mm' : 'A4',
          detail: `Wi-Fi LAN (${ip}:${port})`,
        });
      }
    }),
  ]);

  if (found.length > 0) {
    return {
      found,
      note: `Found ${found.length} wireless printer(s) nearby. Click Connect & Save.`,
    };
  }

  return {
    found: [
      {
        id: 'system-wireless-airprint',
        name: 'System Wireless Printer (AirPrint / Wi-Fi Direct)',
        connection: 'NETWORK_IP',
        address: 'OS-WIRELESS-PRINT',
        suggestedRole: 'A4',
        suggestedPaper: 'A4',
        detail: 'Uses phone/PC nearby wireless printer discovery when printing',
      },
    ],
    note: `Browser HTTPS blocks silent LAN sweeps on ${subnet}.x. Connect via "System Wireless Printer" (AirPrint/Wi-Fi Direct), tap "Scan Bluetooth Printer", or type your printer's Wi-Fi IP above.`,
  };
}
