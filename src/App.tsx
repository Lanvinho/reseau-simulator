import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Cable,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  Cpu,
  Gamepad2,
  GraduationCap,
  HardDrive,
  House,
  Lightbulb,
  BookOpen,
  LockKeyhole,
  Map,
  Monitor,
  Network,
  RotateCcw,
  Router,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Trophy,
  Wifi,
  X,
} from 'lucide-react'
import './App.css'

import {
  DEVICES,
  cloneConfig,
  createDeviceConfig,
  dhcpAssignment,
  emptyInterface,
  fullPortName,
  getPrompt,
  hostMac,
  hostPing,
  ipInSubnet,
  isHostDevice,
  isRouterDevice,
  isSwitchDevice,
  isValidIpv4,
  maskToPrefix,
  networkAddress,
  normalizeInterface,
  pingFrom,
  sameSubnet,
  shortPortName,
  wildcardToMask,
  type DeviceConfig,
  type DeviceId,
  type DeviceKind,
  type HostConfig,
  type ServerServices,
  type Link,
  type LinkEnd,
  type Mode,
  type Runtime,
} from './network'
import { LABS, createRuntime, missionContext, type Lab } from './labs'

type LinkPosition = { id: string; x1: number; y1: number; x2: number; y2: number }
type ConsoleEntry = { prompt: string; command: string; output: string }
type PlayerPosition = { x: number; y: number; facing: 'left' | 'right' | 'up' | 'down' }
type MoveDirection = PlayerPosition['facing']
type IosResult = { config: DeviceConfig; output: string }
type PcResult = { output: string; host?: HostConfig; flag?: 'apiQuery' }

// Empreinte au sol approximative de chaque type d'équipement, en % du plateau.
// Une ellipse épouse mieux l'illustration qu'un rectangle et surtout laisse
// un couloir praticable entre deux appareils pourtant proches à l'écran.
const DEVICE_FOOTPRINT: Record<DeviceKind, { rx: number; ry: number }> = {
  router: { rx: 8.6, ry: 9.4 },
  switch: { rx: 9.4, ry: 9 },
  pc: { rx: 7.8, ry: 10.8 },
  server: { rx: 8.6, ry: 10.4 },
}
// Marge ajoutée à l'empreinte pour déclencher l'interaction de proximité.
const INTERACT_MARGIN = 7

// Distance normalisée à l'ellipse d'un appareil : < 1 signifie « à l'intérieur ».
function deviceOverlap(
  x: number,
  y: number,
  position: { x: number; y: number },
  kind: DeviceKind,
  margin = 0,
) {
  const footprint = DEVICE_FOOTPRINT[kind]
  const nx = (x - position.x) / (footprint.rx + margin)
  const ny = (y - position.y) / (footprint.ry + margin)
  return nx * nx + ny * ny
}

const KEY_DIRECTIONS: Record<string, MoveDirection> = {
  w: 'up',
  arrowup: 'up',
  s: 'down',
  arrowdown: 'down',
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
}
// Déplacement continu : un petit pas à intervalle régulier pendant l'appui.
const MOVE_STEP_X = 2.8
const MOVE_STEP_Y = 3.8
const MOVE_TICK_MS = 55
const DIAGONAL_FACTOR = 0.7

// ---------------------------------------------------------------------------
// Terminal : autocomplétion (Tab) et historique (flèches haut/bas)
// ---------------------------------------------------------------------------
// Mots-clés connus par mode IOS, utilisés pour compléter la commande en cours.
const IOS_COMMANDS: Record<Mode, string[]> = {
  user: ['enable', 'exit', 'help'],
  privileged: [
    'enable',
    'disable',
    'exit',
    'help',
    'show running-config',
    'show startup-config',
    'show ip interface brief',
    'show ip route',
    'show ip protocols',
    'show ip dhcp pool',
    'show ip dhcp binding',
    'show ip ospf neighbor',
    'show ip nat translations',
    'show vlan brief',
    'show interfaces trunk',
    'show interfaces status',
    'show interfaces',
    'show mac address-table',
    'show port-security',
    'show access-lists',
    'show version',
    'show cdp neighbors',
    'configure terminal',
    'copy running-config startup-config',
    'ping',
  ],
  config: [
    'hostname',
    'enable secret',
    'username',
    'ip domain-name',
    'crypto key generate rsa',
    'line vty 0 4',
    'vlan',
    'no vlan',
    'interface',
    'ip route',
    'no ip route',
    'ip default-gateway',
    'no ip default-gateway',
    'ip dhcp pool',
    'ip dhcp excluded-address',
    'router ospf',
    'no router ospf',
    'access-list',
    'no access-list',
    'ip nat inside source list',
    'do',
    'end',
    'exit',
    'help',
  ],
  interface: [
    'description',
    'ip address',
    'no ip address',
    'encapsulation dot1Q',
    'ip helper-address',
    'ip access-group',
    'ip nat inside',
    'ip nat outside',
    'shutdown',
    'no shutdown',
    'switchport mode access',
    'switchport mode trunk',
    'switchport access vlan',
    'switchport trunk allowed vlan',
    'switchport trunk native vlan',
    'switchport port-security',
    'switchport port-security maximum',
    'switchport port-security violation',
    'end',
    'exit',
    'help',
  ],
  vlan: ['name', 'end', 'exit', 'help'],
  dhcp: ['network', 'default-router', 'dns-server', 'lease', 'exit', 'help'],
  ospf: ['network', 'router-id', 'exit', 'help'],
  line: ['transport input ssh', 'transport input telnet', 'login local', 'no shutdown', 'exit', 'help'],
}

// Commandes connues des postes/serveurs (console Windows simulée).
const PC_COMMANDS: string[] = [
  'ipconfig',
  'ipconfig /all',
  'ipconfig /renew',
  'ipconfig /release',
  'ping',
  'nslookup',
  'curl',
  'cls',
  'clear',
  'help',
]

// Complète le mot en cours de frappe comme le fait un terminal Cisco quand on
// appuie sur Tab : mot unique → on l'écrit en entier, plusieurs possibilités →
// on complète jusqu'au plus long préfixe commun.
function completeCommandLine(input: string, keywords: string[]): string {
  if (!input.trim()) return input
  const endsWithSpace = /\s$/.test(input)
  const tokens = input.trim().split(/\s+/)
  const committed = endsWithSpace ? tokens : tokens.slice(0, -1)
  const partial = endsWithSpace ? '' : tokens[tokens.length - 1]
  const committedLower = committed.map((token) => token.toLowerCase())
  const partialLower = partial.toLowerCase()

  // Prochain mot possible pour chaque commande qui correspond à ce qui est déjà saisi.
  const nextWords = new globalThis.Map<string, string>()
  for (const keyword of keywords) {
    const words = keyword.split(/\s+/)
    if (words.length <= committed.length) continue
    if (!committedLower.every((token, index) => words[index].toLowerCase().startsWith(token))) continue
    const next = words[committed.length]
    const lower = next.toLowerCase()
    if (!lower.startsWith(partialLower)) continue
    if (!nextWords.has(lower)) nextWords.set(lower, next)
  }
  if (nextWords.size === 0) return input

  let completion: string
  if (nextWords.size === 1) {
    completion = [...nextWords.values()][0]
  } else {
    // Plusieurs candidats : on garde le plus long préfixe commun.
    const words = [...nextWords.keys()].sort()
    let prefix = words[0]
    for (const word of words.slice(1)) {
      let index = 0
      while (index < prefix.length && index < word.length && prefix[index] === word[index]) index += 1
      prefix = prefix.slice(0, index)
    }
    completion = prefix
  }

  if (!completion) return input
  if (completion.toLowerCase() === partialLower) {
    // Mot déjà complet : on ajoute un espace pour passer au suivant.
    return nextWords.size === 1 && !endsWithSpace ? `${input} ` : input
  }
  const head = endsWithSpace
    ? `${input.replace(/\s+$/, '')} `
    : input.slice(0, input.length - partial.length)
  return head + completion
}

// ---------------------------------------------------------------------------
// Sauvegarde locale de la progression (missions validées et chrono)
// ---------------------------------------------------------------------------
const PROGRESS_STORAGE_KEY = 'netlab.progress.v1'

type StoredProgress = {
  completedByLab: Record<string, number[]>
  elapsedSeconds: number
}

const emptyProgress = (): StoredProgress => ({ completedByLab: {}, elapsedSeconds: 0 })

// Relit la progression depuis localStorage en validant la forme des données
// (une entrée corrompue ne doit jamais empêcher l'application de démarrer).
function loadProgress(): StoredProgress {
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY)
    if (!raw) return emptyProgress()
    const parsed = JSON.parse(raw) as Partial<StoredProgress> | null
    if (!parsed || typeof parsed !== 'object') return emptyProgress()
    const completedByLab: Record<string, number[]> = {}
    if (parsed.completedByLab && typeof parsed.completedByLab === 'object') {
      for (const [labId, missions] of Object.entries(parsed.completedByLab)) {
        if (Array.isArray(missions)) {
          completedByLab[labId] = missions.filter((value): value is number => Number.isInteger(value))
        }
      }
    }
    const elapsedSeconds =
      typeof parsed.elapsedSeconds === 'number' && parsed.elapsedSeconds >= 0
        ? Math.floor(parsed.elapsedSeconds)
        : 0
    return { completedByLab, elapsedSeconds }
  } catch {
    return emptyProgress()
  }
}

function saveProgress(progress: StoredProgress) {
  try {
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress))
  } catch {
    // Stockage indisponible (navigation privée, quota dépassé…) : on continue
    // en mémoire sans interrompre l'utilisateur.
  }
}

function isPortConnected(links: Link[], device: DeviceId, port: string) {
  return links.some(
    (link) =>
      (link.a.device === device && link.a.port === port) ||
      (link.b.device === device && link.b.port === port),
  )
}

function fakeMac(device: DeviceId, port: string) {
  const prefixes: Record<string, string> = {
    router: '0c11.2233',
    switch: '0c22.3344',
    pc: '0c44.5566',
    server: '0c55.6677',
  }
  const index = Math.max(DEVICES[device].ports.indexOf(port), 0) + 1
  const kind = DEVICES[device].kind
  return `${prefixes[kind]}.${index.toString(16).padStart(4, '0')}`
}

function deviceInterfaces(config: DeviceConfig, device: DeviceId) {
  const entries: [string, DeviceConfig['interfaces'][string]][] = DEVICES[device].ports.map(
    (port) => [port, config.interfaces[port]],
  )
  for (const [port, iface] of Object.entries(config.interfaces)) {
    if (port.includes('.')) entries.push([port, iface])
  }
  return entries
}

function showIpInterfaces(config: DeviceConfig, device: DeviceId, links: Link[]) {
  const header = 'Interface              IP-Address      OK? Method Status                Protocol'
  const rows = deviceInterfaces(config, device).map(([port, iface]) => {
    const parent = iface.parent || port
    const connected = isPortConnected(links, device, parent)
    const status = iface.adminUp ? 'up' : 'administratively down'
    const protocol = iface.adminUp && connected ? 'up' : 'down'
    const address = iface.ip || 'unassigned'
    return `${fullPortName(port).padEnd(22)} ${address.padEnd(15)} YES manual ${status.padEnd(21)} ${protocol}`
  })
  return [header, ...rows].join('\n')
}

function showVlanBrief(config: DeviceConfig) {
  const rows = [...new Set(config.vlans)]
    .sort((a, b) => Number(a) - Number(b))
    .map((vlan) => {
      const ports = Object.entries(config.interfaces)
        .filter(([, iface]) => iface.accessVlan === vlan && iface.switchportMode === 'access')
        .map(([port]) => port)
      const name = config.vlanNames[vlan] ?? `VLAN${vlan.padStart(4, '0')}`
      return `${vlan.padEnd(4)} ${name.padEnd(32)} ${'active'.padEnd(9)} ${ports.join(', ') || '--'}`
    })
  return [
    'VLAN Name                             Status    Ports',
    '---- -------------------------------- --------- -------------------------------',
    ...rows,
  ].join('\n')
}

function renderRunningConfig(config: DeviceConfig, device: DeviceId) {
  const body: string[] = [
    'version 15.2',
    'service timestamps debug datetime msec',
    'service timestamps log datetime msec',
    'no service password-encryption',
    '!',
    `hostname ${config.hostname}`,
    '!',
  ]
  if (config.enableSecret) body.push(`enable secret 5 ${config.enableSecret}`, '!')
  if (config.domainName) body.push(`ip domain-name ${config.domainName}`, '!')
  if (config.username) body.push(`username ${config.username} privilege 15 secret 5 *****`, '!')
  if (isSwitchDevice(device)) {
    const vlanIds = [...new Set(config.vlans)].sort((a, b) => Number(a) - Number(b))
    for (const vlan of vlanIds) {
      body.push(`vlan ${vlan}`)
      body.push(` name ${config.vlanNames[vlan] ?? `VLAN${vlan.padStart(4, '0')}`}`)
      body.push('!')
    }
  }
  for (const [port, iface] of deviceInterfaces(config, device)) {
    body.push(`interface ${fullPortName(port)}`)
    if (iface.description) body.push(` description ${iface.description}`)
    if (iface.dot1q) body.push(` encapsulation dot1Q ${iface.dot1q}`)
    if (isSwitchDevice(device)) {
      if (iface.switchportMode !== 'dynamic auto') body.push(` switchport mode ${iface.switchportMode}`)
      if (iface.switchportMode === 'access' && iface.accessVlan !== '1') {
        body.push(` switchport access vlan ${iface.accessVlan}`)
      }
      if (iface.switchportMode === 'trunk') {
        if (iface.allowedVlans !== 'all') {
          body.push(` switchport trunk allowed vlan ${iface.allowedVlans}`)
        }
        if (iface.nativeVlan !== '1') body.push(` switchport trunk native vlan ${iface.nativeVlan}`)
      }
      if (iface.portSecurity.enabled) {
        body.push(' switchport port-security')
        body.push(` switchport port-security maximum ${iface.portSecurity.maximum}`)
        body.push(` switchport port-security violation ${iface.portSecurity.violation}`)
      }
    } else if (iface.ip) {
      body.push(` ip address ${iface.ip} ${iface.mask}`)
    }
    if (iface.helperAddress) body.push(` ip helper-address ${iface.helperAddress}`)
    if (iface.aclIn) body.push(` ip access-group ${iface.aclIn} in`)
    if (iface.aclOut) body.push(` ip access-group ${iface.aclOut} out`)
    if (config.nat.inside.includes(port)) body.push(' ip nat inside')
    if (config.nat.outside.includes(port)) body.push(' ip nat outside')
    if (!iface.adminUp) body.push(' shutdown')
    body.push('!')
  }
  if (isSwitchDevice(device)) {
    if (config.defaultGateway) body.push(`ip default-gateway ${config.defaultGateway}`, '!')
  } else {
    for (const route of config.routes) {
      body.push(`ip route ${route.network} ${route.mask} ${route.nextHop}`)
    }
    if (config.routes.length) body.push('!')
  }
  for (const rule of config.acls) {
    if (rule.protocol === 'ip' && rule.destination === 'any') {
      body.push(
        `access-list ${rule.id} ${rule.action} ${rule.source === 'any' ? 'any' : `${rule.source} ${rule.sourceWildcard}`}`,
      )
    } else {
      body.push(
        `access-list ${rule.id} ${rule.action} ${rule.protocol} ${rule.source === 'any' ? 'any' : `host ${rule.source}`} ${rule.destination === 'any' ? 'any' : `host ${rule.destination}`}`,
      )
    }
  }
  if (config.acls.length) body.push('!')
  for (const pool of config.dhcpPools) {
    body.push(`ip dhcp pool ${pool.name}`)
    body.push(` network ${pool.network} ${pool.mask}`)
    if (pool.defaultRouter) body.push(` default-router ${pool.defaultRouter}`)
    if (pool.dnsServer) body.push(` dns-server ${pool.dnsServer}`)
    body.push('!')
  }
  for (const excluded of config.dhcpExcluded) {
    body.push(`ip dhcp excluded-address ${excluded}`)
  }
  if (config.dhcpExcluded.length) body.push('!')
  if (config.ospf) {
    body.push(`router ospf ${config.ospf.processId}`)
    if (config.ospf.routerId) body.push(` router-id ${config.ospf.routerId}`)
    for (const network of config.ospf.networks) {
      body.push(` network ${network.network} ${network.wildcard} area ${network.area}`)
    }
    body.push('!')
  }
  if (config.nat.overloadAcl) {
    const outsidePort = config.nat.outside[0] ?? 'G0/1'
    body.push(`ip nat inside source list ${config.nat.overloadAcl} interface ${fullPortName(outsidePort)} overload`)
    body.push('!')
  }
  body.push('end')
  return [
    'Building configuration...',
    '',
    `Current configuration : ${body.join('\n').length} bytes`,
    '!',
    ...body,
  ].join('\n')
}

function ospfLearnedRoutes(config: DeviceConfig, device: DeviceId, runtime: Runtime) {
  const learned: { network: string; mask: string; nextHop: string }[] = []
  if (!config.ospf) return learned
  for (const [otherId, other] of Object.entries(runtime.configs)) {
    if (otherId === device || !other.ospf) continue
    for (const iface of Object.values(other.interfaces)) {
      if (!iface.ip || !iface.adminUp) continue
      const shared = Object.values(config.interfaces).some(
        (ours) => ours.ip && ours.adminUp && sameSubnet(ours.ip, ours.mask, iface.ip),
      )
      if (shared) {
        learned.push({
          network: networkAddress(iface.ip, iface.mask),
          mask: iface.mask,
          nextHop: iface.ip,
        })
      }
    }
  }
  return learned
}

function showIpRoute(config: DeviceConfig, device: DeviceId, runtime: Runtime) {
  if (isSwitchDevice(device)) {
    return config.defaultGateway
      ? `Gateway of last resort is ${config.defaultGateway}\n\nDefault gateway is ${config.defaultGateway}`
      : 'IP routing is not enabled.'
  }
  const lines = [
    'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP',
    '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area',
    '',
  ]
  const defaultRoute = config.routes.find(
    (route) => route.network === '0.0.0.0' && route.mask === '0.0.0.0',
  )
  lines.push(
    defaultRoute
      ? `Gateway of last resort is ${defaultRoute.nextHop} to network 0.0.0.0`
      : 'Gateway of last resort is not set',
    '',
  )
  let count = 0
  for (const [port, iface] of deviceInterfaces(config, device)) {
    if (!iface.ip || !iface.adminUp) continue
    const prefix = maskToPrefix(iface.mask) ?? 24
    lines.push(
      `C    ${networkAddress(iface.ip, iface.mask)}/${prefix} is directly connected, ${fullPortName(port)}`,
    )
    count += 1
  }
  for (const route of config.routes) {
    if (route.network === '0.0.0.0' && route.mask === '0.0.0.0') continue
    const prefix = maskToPrefix(route.mask) ?? 24
    lines.push(`S    ${route.network}/${prefix} [1/0] via ${route.nextHop}`)
    count += 1
  }
  for (const route of ospfLearnedRoutes(config, device, runtime)) {
    const learned = config.ospf
    const covers = learned?.networks.some((network) =>
      ipInSubnet(
        route.nextHop,
        networkAddress(network.network, wildcardToMask(network.wildcard)),
        wildcardToMask(network.wildcard),
      ),
    )
    if (!covers) continue
    const prefix = maskToPrefix(route.mask) ?? 24
    lines.push(`O    ${route.network}/${prefix} [110/2] via ${route.nextHop}`)
    count += 1
  }
  if (count === 0) lines.push('% No routes installed.')
  return lines.join('\n')
}

function showInterfaceDetail(config: DeviceConfig, device: DeviceId, port: string, links: Link[]) {
  const ifaceValue = config.interfaces[port] ?? emptyInterface()
  const parent = ifaceValue.parent || port
  const connected = isPortConnected(links, device, parent)
  const status = ifaceValue.adminUp ? 'up' : 'administratively down'
  const protocol = ifaceValue.adminUp && connected ? 'up' : 'down'
  const mac = fakeMac(device, parent)
  const lines = [
    `${fullPortName(port)} is ${status}, line protocol is ${protocol}`,
    `  Hardware is ${DEVICES[device].platform}, address is ${mac} (bia ${mac})`,
  ]
  if (ifaceValue.description) lines.push(`  Description: ${ifaceValue.description}`)
  if (!isSwitchDevice(device) && ifaceValue.ip) {
    lines.push(`  Internet address is ${ifaceValue.ip}/${maskToPrefix(ifaceValue.mask) ?? 24}`)
  }
  if (ifaceValue.dot1q) lines.push(`  Encapsulation 802.1Q Virtual LAN, Vlan ID ${ifaceValue.dot1q}`)
  lines.push(
    '  MTU 1500 bytes, BW 1000000 Kbit/sec, DLY 10 usec,',
    '     reliability 255/255, txload 1/255, rxload 1/255',
    '  Encapsulation ARPA, loopback not set',
  )
  if (isSwitchDevice(device)) {
    const mode =
      ifaceValue.switchportMode === 'access'
        ? 'static access'
        : ifaceValue.switchportMode === 'trunk'
          ? 'trunk'
          : 'dynamic auto'
    lines.push('  Switchport: Enabled', `  Administrative Mode: ${mode}`)
    lines.push(`  Operational Mode: ${ifaceValue.adminUp && connected ? mode : 'down'}`)
    if (ifaceValue.switchportMode === 'trunk') {
      lines.push(`  Trunking Native Mode VLAN: ${ifaceValue.nativeVlan}`)
      lines.push(`  Trunking VLANs Allowed: ${ifaceValue.allowedVlans}`)
    } else {
      lines.push(`  Access Mode VLAN: ${ifaceValue.accessVlan}`)
    }
  } else {
    lines.push('  Full Duplex, 1000Mbps, link type is auto, media type is RJ45')
  }
  lines.push(
    '  ARP type: ARPA, ARP Timeout 04:00:00',
    '  Last input never, output never, output hang never',
    '  Last clearing of "show interface" counters never',
    '  Input queue: 0/75/0/0 (size/max/drops/flushes); Total output drops: 0',
    '  5 minute input rate 0 bits/sec, 0 packets/sec',
    '  5 minute output rate 0 bits/sec, 0 packets/sec',
    '     0 packets input, 0 bytes, 0 no buffer',
    '     0 input errors, 0 CRC, 0 frame, 0 overrun, 0 ignored',
    '     0 packets output, 0 bytes, 0 underruns',
    '     0 output errors, 0 collisions, 0 interface resets',
  )
  return lines.join('\n')
}

function showCdpNeighbors(device: DeviceId, links: Link[], configs: Record<DeviceId, DeviceConfig>) {
  const rows: string[] = []
  for (const link of links) {
    const local = link.a.device === device ? link.a : link.b.device === device ? link.b : null
    if (!local) continue
    const remote = link.a.device === device ? link.b : link.a
    if (DEVICES[remote.device].kind === 'pc') continue
    const capability = DEVICES[remote.device].kind === 'router' ? 'R S I' : 'S I'
    rows.push(
      `${configs[remote.device].hostname.padEnd(16)} ${shortPortName(local.port).padEnd(18)} ` +
        `${'150'.padEnd(12)}${capability.padEnd(12)}${DEVICES[remote.device].platform.padEnd(10)}${shortPortName(remote.port)}`,
    )
  }
  return rows.length
    ? [
        'Capability Codes: R - Router, T - Trans Bridge, S - Switch, H - Host, I - IGMP',
        '',
        'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
        ...rows,
      ].join('\n')
    : 'Aucun voisin CDP détecté.'
}

function showVersion(config: DeviceConfig, device: DeviceId, uptimeSeconds: number) {
  const platform = DEVICES[device].platform
  const weeks = Math.floor(uptimeSeconds / 604800)
  const days = Math.floor((uptimeSeconds % 604800) / 86400)
  const hours = Math.floor((uptimeSeconds % 86400) / 3600)
  const minutes = Math.floor((uptimeSeconds % 3600) / 60)
  return [
    `Cisco IOS Software, ${platform} Software (${platform}-UNIVERSALK9-M), Version 15.2(7)E, RELEASE SOFTWARE (fc2)`,
    'Technical Support: http://www.cisco.com/techsupport',
    'Copyright (c) 1986-2026 by Cisco Systems, Inc.',
    '',
    `ROM: ${platform} Boot Loader`,
    '',
    `${config.hostname} uptime is ${weeks} weeks, ${days} days, ${hours} hours, ${minutes} minutes`,
    'System returned to ROM by power-on',
    `System image file is "flash:${platform.toLowerCase()}-universalk9-mz.152-7.E.bin"`,
    '',
    `cisco ${platform} (PowerPC405) processor with 131072K bytes of memory.`,
    'Processor board ID FOC1234X5Y6',
    `${DEVICES[device].ports.length} Ethernet interface(s)`,
    'Base ethernet MAC Address       : 0c:11:22:33:44:55',
    `Model number                    : ${platform}`,
    '',
    'Configuration register is 0xF',
  ].join('\n')
}

function showDhcpPools(config: DeviceConfig) {
  if (!config.dhcpPools.length) return 'Aucun pool DHCP configuré.'
  return config.dhcpPools
    .map((pool) =>
      [
        `Pool ${pool.name} :`,
        ` Network          : ${pool.network} ${pool.mask}`,
        ` Default Router   : ${pool.defaultRouter || 'non défini'}`,
        ` DNS Server       : ${pool.dnsServer || 'non défini'}`,
        ` Lease            : ${pool.lease || '1 jour'}`,
      ].join('\n'),
    )
    .join('\n\n')
}

function showDhcpBindings(runtime: Runtime) {
  const rows = Object.entries(runtime.hosts)
    .filter(([, host]) => host.dhcp && host.ip)
    .map(([device, host]) => `${hostMac(runtime, device)}  ${host.ip.padEnd(16)} Infinite   Automatic  ${device}`)
  return rows.length
    ? ['IP address       Client-ID/              Lease expiration        Type', ...rows].join('\n')
    : 'Aucune attribution DHCP active.'
}

function showOspfNeighbors(config: DeviceConfig, device: DeviceId, runtime: Runtime) {
  if (!config.ospf) return '% OSPF n’est pas activé.'
  const rows: string[] = []
  for (const [otherId, other] of Object.entries(runtime.configs)) {
    if (otherId === device || !other.ospf) continue
    for (const iface of Object.values(other.interfaces)) {
      if (!iface.ip || !iface.adminUp) continue
      const shared = Object.entries(config.interfaces).find(
        ([, ours]) => ours.ip && ours.adminUp && sameSubnet(ours.ip, ours.mask, iface.ip),
      )
      if (shared) {
        rows.push(
          `${otherId.toUpperCase().padEnd(10)} 1 FULL/DR       00:00:32   ${iface.ip.padEnd(16)} ${fullPortName(shared[0])}`,
        )
        break
      }
    }
  }
  return rows.length
    ? ['Neighbor ID     Pri   State           Dead Time   Address         Interface', ...rows].join('\n')
    : 'Aucun voisin OSPF. Vérifiez les commandes network et les adresses.'
}

function showMacTable(runtime: Runtime, device: DeviceId) {
  const config = runtime.configs[device]
  const rows: string[] = []
  for (const port of DEVICES[device].ports) {
    const iface = config.interfaces[port]
    if (iface.switchportMode !== 'access' || !iface.adminUp) continue
    for (const [hostId, host] of Object.entries(runtime.hosts)) {
      const link = runtime.links.find((item) =>
        (item.a.device === hostId && item.b.device === device && item.b.port === port) ||
        (item.b.device === hostId && item.a.device === device && item.a.port === port),
      )
      if (link && host.ip) {
        rows.push(`${iface.accessVlan.padEnd(6)} ${hostMac(runtime, hostId).padEnd(16)} DYNAMIC     ${port}`)
      }
    }
  }
  return rows.length
    ? ['Vlan    Mac Address       Type        Ports', ...rows].join('\n')
    : 'Table d’adresses MAC vide.'
}

function showPortSecurity(runtime: Runtime, device: DeviceId) {
  const config = runtime.configs[device]
  const rows = DEVICES[device].ports
    .filter((port) => config.interfaces[port].portSecurity.enabled)
    .map((port) => {
      const security = config.interfaces[port].portSecurity
      const host = Object.keys(runtime.hosts).find((hostId) =>
        runtime.links.some(
          (item) =>
            (item.a.device === hostId && item.b.device === device && item.b.port === port) ||
            (item.b.device === hostId && item.a.device === device && item.a.port === port),
        ),
      )
      return `${port.padEnd(10)} ${security.maximum.toString().padEnd(8)} ${(host ? hostMac(runtime, host) : '---').padEnd(16)} ${security.violation}`
    })
  return rows.length
    ? ['Port      Max MAC    Current MAC      Violation', ...rows].join('\n')
    : 'Port security désactivé sur toutes les interfaces.'
}

function showNatTranslations(runtime: Runtime, device: DeviceId) {
  const config = runtime.configs[device]
  if (!config.nat.inside.length || !config.nat.outside.length) {
    return 'Aucune traduction NAT active.'
  }
  const outsidePort = config.nat.outside[0]
  const outsideIp = config.interfaces[outsidePort]?.ip
  if (!outsideIp) return 'Aucune traduction NAT active.'
  const rows = Object.entries(runtime.hosts)
    .filter(([, host]) => host.ip && config.nat.inside.some((port) => {
      const iface = config.interfaces[port]
      return iface?.ip && sameSubnet(iface.ip, iface.mask, host.ip)
    }))
    .map(
      ([, host], index) =>
        `icmp ${host.ip}:${index + 1}            ${outsideIp}:${index + 1}         ---    ---`,
    )
  return rows.length
    ? ['Pro Inside global      Inside local       Outside local      Outside global', ...rows].join('\n')
    : 'Aucune traduction NAT active.'
}

function showAccessLists(config: DeviceConfig) {
  if (!config.acls.length) return 'Aucune ACL configurée.'
  return config.acls
    .map((rule) => {
      const source =
        rule.source === 'any' ? 'any' : rule.sourceWildcard === '0.0.0.0' ? `host ${rule.source}` : `${rule.source} ${rule.sourceWildcard}`
      const destination =
        rule.destination === 'any'
          ? 'any'
          : rule.destinationWildcard === '0.0.0.0'
            ? `host ${rule.destination}`
            : `${rule.destination} ${rule.destinationWildcard}`
      return `${rule.protocol === 'ip' && rule.destination === 'any' ? 'Standard' : 'Extended'} IP access list ${rule.id}\n    ${rule.action} ${rule.protocol} ${source} ${rule.protocol === 'ip' && rule.destination === 'any' ? '' : destination}`.trimEnd()
    })
    .join('\n')
}

function iosHelp(config: DeviceConfig) {
  const sections: Record<string, string[]> = {
    user: ['enable — passer en mode privilégié', 'exit — quitter la session'],
    privileged: [
      'show running-config — configuration active',
      'show ip interface brief — état des interfaces',
      'show ip route — table de routage',
      'show vlan brief / show interfaces trunk — LAN commuté',
      'show ip dhcp binding — baux DHCP',
      'show ip ospf neighbor — voisins OSPF',
      'show ip nat translations — traductions NAT',
      'show mac address-table / show port-security',
      'ping <adresse> — tester la connectivité',
      'configure terminal — entrer en configuration',
      'copy running-config startup-config — enregistrer',
      'disable — revenir en mode utilisateur',
    ],
    config: [
      'hostname <nom>',
      'interface <port>',
      'vlan <id> (commutateur)',
      'ip route <réseau> <masque> <prochain-saut> (routeur)',
      'ip default-gateway <adresse> (commutateur)',
      'ip dhcp pool <nom> — créer un pool DHCP',
      'ip dhcp excluded-address <adresse>',
      'router ospf <pid> — activer OSPF',
      'access-list <id> permit|deny ...',
      'ip domain-name / username / enable secret / line vty (SSH)',
      'do <commande privilégiée>',
      'end — revenir en mode privilégié',
    ],
    interface: [
      'description <texte>',
      'ip address <adresse> <masque> (routeur)',
      'encapsulation dot1Q <vlan> (sous-interface)',
      'ip helper-address <adresse> (relais DHCP)',
      'shutdown / no shutdown',
      'switchport mode access | trunk (commutateur)',
      'switchport access vlan <id>',
      'switchport trunk allowed vlan <liste>',
      'switchport trunk native vlan <id>',
      'switchport port-security',
      'ip access-group <id> in|out',
      'ip nat inside | outside',
      'end — revenir en mode privilégié',
    ],
    vlan: ['name <nom>', 'end — revenir en mode privilégié'],
    dhcp: ['network <réseau> <masque>', 'default-router <adresse>', 'dns-server <adresse>', 'lease <jours>', 'exit'],
    ospf: ['network <réseau> <wildcard> area <id>', 'router-id <adresse>', 'exit'],
    line: ['transport input ssh', 'login local', 'exit'],
  }
  return ['Commandes disponibles :', ...sections[config.mode].map((line) => `  ${line}`)].join('\n')
}

function parseAclAddress(tokens: string[], index: number) {
  if (tokens[index] === 'any') return { address: 'any', wildcard: 'any', next: index + 1 }
  if (tokens[index] === 'host' && tokens[index + 1]) {
    return { address: tokens[index + 1], wildcard: '0.0.0.0', next: index + 2 }
  }
  if (tokens[index] && tokens[index + 1]) {
    return { address: tokens[index], wildcard: tokens[index + 1], next: index + 2 }
  }
  return null
}

function runIosCommand(
  original: DeviceConfig,
  device: DeviceId,
  rawCommand: string,
  runtime: Runtime,
  uptimeSeconds: number,
): IosResult {
  const config = cloneConfig(original)
  const command = rawCommand.trim().replace(/\s+/g, ' ')
  const lower = command.toLowerCase()
  if (!command) return { config, output: '' }

  const doCommand = command.match(/^do\s+(.+)$/i)
  if (doCommand && config.mode !== 'user' && config.mode !== 'privileged') {
    const result = runIosCommand(
      { ...config, mode: 'privileged' },
      device,
      doCommand[1],
      runtime,
      uptimeSeconds,
    )
    return {
      config: {
        ...result.config,
        mode: config.mode,
        currentInterface: config.currentInterface,
        currentVlan: config.currentVlan,
        currentPool: config.currentPool,
        currentOspf: config.currentOspf,
      },
      output: result.output,
    }
  }

  if (lower === 'enable' || lower === 'en') {
    config.mode = 'privileged'
    return { config, output: '' }
  }
  if (lower === 'disable') {
    config.mode = 'user'
    return { config, output: '' }
  }
  if (lower === 'configure terminal' || lower === 'conf t' || lower === 'config t') {
    if (config.mode !== 'privileged' && config.mode !== 'config') {
      return { config, output: '% Entrez d’abord en mode privilégié avec « enable ».' }
    }
    config.mode = 'config'
    config.currentInterface = null
    config.currentVlan = null
    config.currentPool = null
    config.currentOspf = null
    return { config, output: 'Entrez les commandes de configuration, une par ligne. Terminez par Ctrl+Z.' }
  }
  if (lower === 'end' || lower === 'ctrl+z') {
    config.mode = 'privileged'
    config.currentInterface = null
    config.currentVlan = null
    config.currentPool = null
    config.currentOspf = null
    return { config, output: '' }
  }
  if (lower === 'exit') {
    if (['interface', 'vlan', 'dhcp', 'ospf', 'line'].includes(config.mode)) config.mode = 'config'
    else if (config.mode === 'config') config.mode = 'privileged'
    else if (config.mode === 'privileged') config.mode = 'user'
    config.currentInterface = null
    config.currentVlan = null
    config.currentPool = null
    config.currentOspf = null
    return { config, output: '' }
  }
  if (lower === '?' || lower === 'help') {
    return { config, output: iosHelp(config) }
  }

  // ------------------------------------------------------------- show
  if (/^sh(?:ow)?\s+ip\s+int(?:erface)?\s+bri(?:ef)?$/.test(lower)) {
    return { config, output: showIpInterfaces(config, device, runtime.links) }
  }
  if (/^sh(?:ow)?\s+vlan\s+bri(?:ef)?$/.test(lower)) {
    return { config, output: showVlanBrief(config) }
  }
  if (/^sh(?:ow)?\s+int(?:erfaces?)?\s+trunk$/.test(lower)) {
    const rows = DEVICES[device].ports
      .filter((port) => {
        const iface = config.interfaces[port]
        return (
          iface.switchportMode === 'trunk' &&
          iface.adminUp &&
          isPortConnected(runtime.links, device, port)
        )
      })
      .map(
        (port) =>
          `${port.padEnd(12)} 802.1q         trunking     ${config.interfaces[port].allowedVlans}`,
      )
    return {
      config,
      output: rows.length
        ? ['Port         Encapsulation  Status       Allowed VLANs', ...rows].join('\n')
        : 'Aucune interface trunk active.',
    }
  }
  if (/^sh(?:ow)?\s+int(?:erfaces?)?\s+status$/.test(lower)) {
    const rows = DEVICES[device].ports.map((port) => {
      const iface = config.interfaces[port] ?? emptyInterface()
      const connected = isPortConnected(runtime.links, device, port)
      const vlan = iface.switchportMode === 'trunk' ? 'trunk' : iface.accessVlan
      return `${port.padEnd(12)} ${(iface.adminUp && connected ? 'connected' : 'notconnect').padEnd(14)} ${vlan.padEnd(8)} ${iface.switchportMode}`
    })
    return { config, output: ['Port         Status         VLAN     Duplex  Speed  Type', ...rows].join('\n') }
  }
  if (/^sh(?:ow)?\s+run(?:ning)?(?:-config)?$/.test(lower)) {
    return { config, output: renderRunningConfig(config, device) }
  }
  if (/^sh(?:ow)?\s+start(?:up)?(?:-config)?$/.test(lower)) {
    return { config, output: config.savedConfig ?? 'startup-config is not present' }
  }
  if (/^sh(?:ow)?\s+ip\s+(?:route|ro)$/.test(lower)) {
    return { config, output: showIpRoute(config, device, runtime) }
  }
  if (/^sh(?:ow)?\s+cdp\s+nei(?:ghbors?)?$/.test(lower)) {
    return { config, output: showCdpNeighbors(device, runtime.links, runtime.configs) }
  }
  if (/^sh(?:ow)?\s+ver(?:sion)?$/.test(lower)) {
    return { config, output: showVersion(config, device, uptimeSeconds) }
  }
  if (/^sh(?:ow)?\s+ip\s+dhcp\s+pool$/.test(lower)) {
    return { config, output: showDhcpPools(config) }
  }
  if (/^sh(?:ow)?\s+ip\s+dhcp\s+binding$/.test(lower)) {
    return { config, output: showDhcpBindings(runtime) }
  }
  if (/^sh(?:ow)?\s+ip\s+ospf\s+nei(?:ghbors?)?$/.test(lower)) {
    return { config, output: showOspfNeighbors(config, device, runtime) }
  }
  if (/^sh(?:ow)?\s+ip\s+prot(?:ocols)?$/.test(lower)) {
    return {
      config,
      output: config.ospf
        ? `Routing Protocol is "ospf ${config.ospf.processId}"\n  Router ID: ${config.ospf.routerId || 'automatique'}\n  Number of areas: 1 (area 0)`
        : 'No routing protocols configured.',
    }
  }
  if (/^sh(?:ow)?\s+mac\s+address-table$/.test(lower)) {
    return { config, output: showMacTable(runtime, device) }
  }
  if (/^sh(?:ow)?\s+port-security$/.test(lower)) {
    return { config, output: showPortSecurity(runtime, device) }
  }
  if (/^sh(?:ow)?\s+ip\s+nat\s+translations$/.test(lower)) {
    return { config, output: showNatTranslations(runtime, device) }
  }
  if (/^sh(?:ow)?\s+access-lists?$/.test(lower)) {
    return { config, output: showAccessLists(config) }
  }
  if (/^sh(?:ow)?\s+int(?:erfaces?)?$/.test(lower)) {
    return {
      config,
      output: deviceInterfaces(config, device)
        .map(([port]) => showInterfaceDetail(config, device, port, runtime.links))
        .join('\n\n'),
    }
  }
  const interfaceDetail = command.match(/^sh(?:ow)?\s+int(?:erfaces?)?\s+(\S+)$/i)
  if (interfaceDetail) {
    const port = normalizeInterface(interfaceDetail[1], device)
    if (!port) return { config, output: `% Interface inconnue : ${interfaceDetail[1]}` }
    return { config, output: showInterfaceDetail(config, device, port, runtime.links) }
  }

  // ------------------------------------------------------- configuration
  const hostname = command.match(/^hostname\s+(\S+)$/i)
  if (hostname && config.mode === 'config') {
    config.hostname = hostname[1]
    return { config, output: '' }
  }
  if (lower.startsWith('enable secret ') && config.mode === 'config') {
    config.enableSecret = command.slice('enable secret '.length).trim()
    return { config, output: '' }
  }
  const username = command.match(/^username\s+(\S+)(?:\s+privilege\s+\d+)?\s+secret\s+(\S+)$/i)
  if (username && config.mode === 'config') {
    config.username = username[1]
    return { config, output: '' }
  }
  const domainName = command.match(/^ip domain-name\s+(\S+)$/i)
  if (domainName && config.mode === 'config') {
    config.domainName = domainName[1]
    return { config, output: '' }
  }
  if (/^crypto\s+key\s+generate\s+rsa/i.test(command) && config.mode === 'config') {
    return {
      config,
      output: `The name for the keys will be: ${config.hostname}.${config.domainName || 'lab.local'}\n% Generating 1024 bit RSA keys, keys will be non-exportable...\n[OK]`,
    }
  }
  if (/^line\s+vty\s+0\s+4$/i.test(command) && config.mode === 'config') {
    config.mode = 'line'
    return { config, output: '' }
  }
  if (config.mode === 'line') {
    if (/^transport\s+input\s+ssh$/i.test(command)) {
      config.vtySsh = true
      return { config, output: '' }
    }
    if (/^transport\s+input\s+telnet$/i.test(command)) {
      config.vtySsh = false
      return { config, output: '' }
    }
    if (/^(login\s+local|no\s+shutdown)$/i.test(command)) return { config, output: '' }
  }

  const noVlan = command.match(/^no vlan\s+(\d+)$/i)
  if (noVlan && config.mode === 'config') {
    if (!isSwitchDevice(device)) {
      return { config, output: '% La commande vlan est réservée aux commutateurs.' }
    }
    const vlanId = noVlan[1]
    if (vlanId === '1') return { config, output: '% Le VLAN 1 ne peut pas être supprimé.' }
    config.vlans = config.vlans.filter((item) => item !== vlanId)
    delete config.vlanNames[vlanId]
    for (const iface of Object.values(config.interfaces)) {
      if (iface.accessVlan === vlanId) iface.accessVlan = '1'
    }
    return { config, output: '' }
  }
  const vlan = command.match(/^vlan\s+(\d+)$/i)
  if (vlan && config.mode === 'config') {
    if (!isSwitchDevice(device)) {
      return { config, output: '% La commande vlan est réservée aux commutateurs.' }
    }
    const vlanId = vlan[1]
    config.currentVlan = vlanId
    config.mode = 'vlan'
    if (!config.vlans.includes(vlanId)) {
      config.vlans.push(vlanId)
      config.vlanNames[vlanId] = `VLAN${vlanId.padStart(4, '0')}`
    }
    return { config, output: '' }
  }

  const ipRoute = command.match(/^ip route\s+(\S+)\s+(\S+)\s+(\S+)$/i)
  if (ipRoute && config.mode === 'config') {
    if (!isRouterDevice(device)) {
      return { config, output: '% Le routage IP est réservé au routeur.' }
    }
    const [, network, mask, nextHop] = ipRoute
    if (!isValidIpv4(network) || !isValidIpv4(nextHop) || maskToPrefix(mask) === null) {
      return { config, output: '% Adresse IPv4 ou masque invalide.' }
    }
    const exists = config.routes.some(
      (route) => route.network === network && route.mask === mask && route.nextHop === nextHop,
    )
    if (exists) return { config, output: '% Cette route statique existe déjà.' }
    config.routes.push({ network, mask, nextHop })
    return { config, output: '' }
  }
  const noIpRoute = command.match(/^no ip route\s+(\S+)\s+(\S+)\s+(\S+)$/i)
  if (noIpRoute && config.mode === 'config') {
    const [, network, mask, nextHop] = noIpRoute
    const before = config.routes.length
    config.routes = config.routes.filter(
      (route) => !(route.network === network && route.mask === mask && route.nextHop === nextHop),
    )
    return { config, output: config.routes.length === before ? '% Route introuvable.' : '' }
  }
  const defaultGateway = command.match(/^ip default-gateway\s+(\S+)$/i)
  if (defaultGateway && config.mode === 'config') {
    if (!isSwitchDevice(device)) return { config, output: '% Commande réservée aux commutateurs.' }
    if (!isValidIpv4(defaultGateway[1])) return { config, output: '% Adresse IPv4 invalide.' }
    config.defaultGateway = defaultGateway[1]
    return { config, output: '' }
  }
  if (/^no ip default-gateway$/i.test(command) && config.mode === 'config') {
    config.defaultGateway = ''
    return { config, output: '' }
  }

  const excluded = command.match(/^ip dhcp excluded-address\s+(\S+)(?:\s+(\S+))?$/i)
  if (excluded && config.mode === 'config') {
    if (!isValidIpv4(excluded[1])) return { config, output: '% Adresse IPv4 invalide.' }
    config.dhcpExcluded.push(excluded[2] ? `${excluded[1]}-${excluded[2]}` : excluded[1])
    return { config, output: '' }
  }
  const dhcpPool = command.match(/^ip dhcp pool\s+(\S+)$/i)
  if (dhcpPool && config.mode === 'config') {
    if (!isRouterDevice(device)) return { config, output: '% Commande réservée aux routeurs.' }
    config.mode = 'dhcp'
    config.currentPool = dhcpPool[1]
    if (!config.dhcpPools.some((pool) => pool.name === dhcpPool[1])) {
      config.dhcpPools.push({
        name: dhcpPool[1],
        network: '',
        mask: '',
        defaultRouter: '',
        dnsServer: '',
        lease: '1',
      })
    }
    return { config, output: '' }
  }
  if (config.mode === 'dhcp' && config.currentPool) {
    const pool = config.dhcpPools.find((item) => item.name === config.currentPool)
    if (pool) {
      const network = command.match(/^network\s+(\S+)\s+(\S+)$/i)
      if (network && isValidIpv4(network[1]) && maskToPrefix(network[2]) !== null) {
        pool.network = network[1]
        pool.mask = network[2]
        return { config, output: '' }
      }
      const router = command.match(/^default-router\s+(\S+)$/i)
      if (router && isValidIpv4(router[1])) {
        pool.defaultRouter = router[1]
        return { config, output: '' }
      }
      const dns = command.match(/^dns-server\s+(\S+)$/i)
      if (dns && isValidIpv4(dns[1])) {
        pool.dnsServer = dns[1]
        return { config, output: '' }
      }
      const lease = command.match(/^lease\s+(\d+)$/i)
      if (lease) {
        pool.lease = lease[1]
        return { config, output: '' }
      }
    }
  }

  const routerOspf = command.match(/^router ospf\s+(\d+)$/i)
  if (routerOspf && config.mode === 'config') {
    if (!isRouterDevice(device)) return { config, output: '% Commande réservée aux routeurs.' }
    config.mode = 'ospf'
    config.currentOspf = routerOspf[1]
    config.ospf = { processId: routerOspf[1], routerId: '', networks: [] }
    return { config, output: '' }
  }
  if (/^no router ospf/i.test(command) && config.mode === 'config') {
    config.ospf = null
    return { config, output: '' }
  }
  if (config.mode === 'ospf') {
    const network = command.match(/^network\s+(\S+)\s+(\S+)\s+area\s+(\S+)$/i)
    if (network && isValidIpv4(network[1]) && isValidIpv4(network[2])) {
      config.ospf?.networks.push({ network: network[1], wildcard: network[2], area: network[3] })
      return { config, output: '' }
    }
    const routerId = command.match(/^router-id\s+(\S+)$/i)
    if (routerId && isValidIpv4(routerId[1]) && config.ospf) {
      config.ospf.routerId = routerId[1]
      return { config, output: '' }
    }
  }

  // ACL
  if (lower.startsWith('access-list ') && config.mode === 'config') {
    const tokens = command.split(' ')
    const id = tokens[1]
    const action = tokens[2]?.toLowerCase()
    if (!id || (action !== 'permit' && action !== 'deny')) {
      return { config, output: '% Syntaxe ACL invalide.' }
    }
    const protocol = tokens[3]?.toLowerCase()
    const extended = ['ip', 'icmp', 'tcp', 'udp'].includes(protocol)
    if (extended) {
      const source = parseAclAddress(tokens, 4)
      const destination = source ? parseAclAddress(tokens, source.next) : null
      if (!source || !destination) return { config, output: '% Syntaxe ACL étendue invalide.' }
      config.acls.push({
        id,
        action,
        protocol,
        source: source.address,
        sourceWildcard: source.wildcard,
        destination: destination.address,
        destinationWildcard: destination.wildcard,
      })
    } else {
      const source = parseAclAddress(tokens, 3)
      if (!source) return { config, output: '% Syntaxe ACL standard invalide.' }
      config.acls.push({
        id,
        action,
        protocol: 'ip',
        source: source.address,
        sourceWildcard: source.wildcard,
        destination: 'any',
        destinationWildcard: 'any',
      })
    }
    return { config, output: '' }
  }
  if (/^no access-list\s+\S+$/i.test(command) && config.mode === 'config') {
    const id = command.split(/\s+/)[2]
    config.acls = config.acls.filter((rule) => rule.id !== id)
    return { config, output: '' }
  }

  // NAT global
  const natOverload = command.match(
    /^ip nat inside source list\s+(\S+)\s+interface\s+(\S+)\s+overload$/i,
  )
  if (natOverload && config.mode === 'config') {
    if (!isRouterDevice(device)) return { config, output: '% Commande réservée aux routeurs.' }
    config.nat.overloadAcl = natOverload[1]
    const port = normalizeInterface(natOverload[2], device)
    if (port && !config.nat.outside.includes(port)) config.nat.outside.push(port)
    return { config, output: '' }
  }
  if (/^no ip nat inside source list/i.test(command) && config.mode === 'config') {
    config.nat.overloadAcl = null
    return { config, output: '' }
  }

  const interfaceMatch = command.match(/^int(?:erface)?\s+(.+)$/i)
  if (interfaceMatch && config.mode === 'config') {
    const port = normalizeInterface(interfaceMatch[1], device)
    if (!port) {
      return { config, output: `% Interface inconnue. Interfaces disponibles : ${DEVICES[device].ports.join(', ')}` }
    }
    if (port.includes('.') && !config.interfaces[port]) {
      config.interfaces[port] = {
        ...emptyInterface(),
        parent: port.split('.')[0],
      }
    }
    config.currentInterface = port
    config.mode = 'interface'
    return { config, output: '' }
  }
  if (config.mode === 'vlan' && config.currentVlan) {
    const vlanName = command.match(/^name\s+(\S+)$/i)
    if (vlanName) {
      config.vlanNames[config.currentVlan] = vlanName[1]
      return { config, output: '' }
    }
    if (/^no name$/i.test(command)) {
      config.vlanNames[config.currentVlan] = `VLAN${config.currentVlan.padStart(4, '0')}`
      return { config, output: '' }
    }
  }

  if (config.mode === 'interface' && config.currentInterface) {
    const iface = config.interfaces[config.currentInterface]
    const isSub = config.currentInterface.includes('.')

    const description = command.match(/^description\s+(.+)$/i)
    if (description) {
      iface.description = description[1].trim().slice(0, 240)
      return { config, output: '' }
    }
    if (/^no description$/i.test(command)) {
      iface.description = ''
      return { config, output: '' }
    }
    const dot1q = command.match(/^encapsulation dot1q\s+(\d+)$/i)
    if (dot1q) {
      if (!isSub) return { config, output: '% L’encapsulation dot1Q s’applique à une sous-interface.' }
      iface.dot1q = dot1q[1]
      return { config, output: '' }
    }
    const address = command.match(/^ip address\s+(\S+)\s+(\S+)$/i)
    if (address) {
      if (isSwitchDevice(device)) {
        return { config, output: '% Configurez une adresse IP sur une interface de routeur.' }
      }
      if (!isValidIpv4(address[1]) || maskToPrefix(address[2]) === null) {
        return { config, output: '% Adresse IPv4 ou masque invalide.' }
      }
      iface.ip = address[1]
      iface.mask = address[2]
      return { config, output: '' }
    }
    if (/^no ip address$/i.test(command)) {
      iface.ip = ''
      iface.mask = ''
      return { config, output: '' }
    }
    const helper = command.match(/^ip helper-address\s+(\S+)$/i)
    if (helper) {
      if (!isValidIpv4(helper[1])) return { config, output: '% Adresse IPv4 invalide.' }
      iface.helperAddress = helper[1]
      return { config, output: '' }
    }
    if (/^no ip helper-address$/i.test(command)) {
      iface.helperAddress = ''
      return { config, output: '' }
    }
    if (lower === 'no shutdown' || lower === 'no shut') {
      iface.adminUp = true
      return { config, output: 'Interface activée.' }
    }
    if (lower === 'shutdown' || lower === 'shut') {
      iface.adminUp = false
      return { config, output: 'Interface désactivée.' }
    }
    const switchportMode = command.match(/^switchport mode (access|trunk|dynamic auto|dynamic desirable)$/i)
    if (switchportMode) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      iface.switchportMode = switchportMode[1].toLowerCase()
      return { config, output: '' }
    }
    const allowedVlans = command.match(/^switchport trunk allowed vlan\s+(all|[\d,]+)$/i)
    if (allowedVlans) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      if (iface.switchportMode !== 'trunk') {
        return { config, output: '% Configurez d’abord « switchport mode trunk » sur cette interface.' }
      }
      if (allowedVlans[1].toLowerCase() === 'all') {
        iface.allowedVlans = 'all'
        return { config, output: '' }
      }
      const vlanIds = [...new Set(allowedVlans[1].split(',').map((id) => id.trim()).filter(Boolean))]
      const missingVlan = vlanIds.find((id) => !config.vlans.includes(id))
      if (missingVlan) return { config, output: `% Le VLAN ${missingVlan} n’existe pas sur ce commutateur.` }
      iface.allowedVlans = vlanIds.sort((a, b) => Number(a) - Number(b)).join(',')
      return { config, output: '' }
    }
    const allowedVlansEdit = command.match(/^switchport trunk allowed vlan (add|remove)\s+([\d,]+)$/i)
    if (allowedVlansEdit) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      if (iface.switchportMode !== 'trunk') {
        return { config, output: '% Configurez d’abord « switchport mode trunk » sur cette interface.' }
      }
      if (iface.allowedVlans === 'all') {
        return {
          config,
          output: '% Tous les VLAN sont déjà autorisés. Utilisez « switchport trunk allowed vlan <liste> ».',
        }
      }
      const current = iface.allowedVlans.split(',').filter(Boolean)
      const incoming = [...new Set(allowedVlansEdit[2].split(',').map((id) => id.trim()).filter(Boolean))]
      const missingVlan = incoming.find((id) => !config.vlans.includes(id))
      if (missingVlan) return { config, output: `% Le VLAN ${missingVlan} n’existe pas sur ce commutateur.` }
      const next =
        allowedVlansEdit[1].toLowerCase() === 'add'
          ? [...new Set([...current, ...incoming])]
          : current.filter((id) => !incoming.includes(id))
      iface.allowedVlans = next.sort((a, b) => Number(a) - Number(b)).join(',') || 'none'
      return { config, output: '' }
    }
    if (/^no switchport trunk allowed vlan$/i.test(command)) {
      iface.allowedVlans = 'all'
      return { config, output: '' }
    }
    const nativeVlan = command.match(/^switchport trunk native vlan\s+(\d+)$/i)
    if (nativeVlan) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      if (!config.vlans.includes(nativeVlan[1])) {
        return { config, output: `% Le VLAN ${nativeVlan[1]} n’existe pas.` }
      }
      iface.nativeVlan = nativeVlan[1]
      return { config, output: '' }
    }
    if (/^no switchport trunk native vlan$/i.test(command)) {
      iface.nativeVlan = '1'
      return { config, output: '' }
    }
    const accessVlan = command.match(/^switchport access vlan\s+(\d+)$/i)
    if (accessVlan) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      if (!config.vlans.includes(accessVlan[1])) {
        return { config, output: `% Le VLAN ${accessVlan[1]} n’existe pas. Créez-le d’abord avec « vlan ${accessVlan[1]} ».` }
      }
      iface.accessVlan = accessVlan[1]
      return { config, output: '' }
    }
    if (/^no switchport access vlan$/i.test(command)) {
      iface.accessVlan = '1'
      return { config, output: '' }
    }
    if (/^switchport port-security$/i.test(command)) {
      if (!isSwitchDevice(device)) {
        return { config, output: '% Cette commande est réservée aux commutateurs.' }
      }
      iface.portSecurity.enabled = true
      return { config, output: '' }
    }
    if (/^no switchport port-security$/i.test(command)) {
      iface.portSecurity.enabled = false
      return { config, output: '' }
    }
    const maximum = command.match(/^switchport port-security maximum\s+(\d+)$/i)
    if (maximum) {
      iface.portSecurity.maximum = Math.max(1, Number(maximum[1]))
      return { config, output: '' }
    }
    const violation = command.match(/^switchport port-security violation (protect|restrict|shutdown)$/i)
    if (violation) {
      iface.portSecurity.violation = violation[1].toLowerCase() as 'protect' | 'restrict' | 'shutdown'
      return { config, output: '' }
    }
    if (/^switchport port-security mac-address sticky$/i.test(command)) {
      return { config, output: '' }
    }
    const accessGroup = command.match(/^ip access-group\s+(\S+)\s+(in|out)$/i)
    if (accessGroup) {
      if (!config.acls.some((rule) => rule.id === accessGroup[1])) {
        return { config, output: `% L’ACL ${accessGroup[1]} n’existe pas.` }
      }
      if (accessGroup[2].toLowerCase() === 'in') iface.aclIn = accessGroup[1]
      else iface.aclOut = accessGroup[1]
      return { config, output: '' }
    }
    if (/^ip nat inside$/i.test(command)) {
      if (!config.nat.inside.includes(config.currentInterface)) {
        config.nat.inside.push(config.currentInterface)
      }
      config.nat.outside = config.nat.outside.filter((port) => port !== config.currentInterface)
      return { config, output: '' }
    }
    if (/^ip nat outside$/i.test(command)) {
      if (!config.nat.outside.includes(config.currentInterface)) {
        config.nat.outside.push(config.currentInterface)
      }
      config.nat.inside = config.nat.inside.filter((port) => port !== config.currentInterface)
      return { config, output: '' }
    }
  }

  if (
    /^copy\s+(?:running-config|run)\s+(?:startup-config|start)$/i.test(command) ||
    /^write(?:\s+memory)?$/i.test(command) ||
    lower === 'wr' ||
    lower === 'wr mem'
  ) {
    config.savedConfig = renderRunningConfig(config, device)
    return { config, output: 'Building configuration...\n[OK]' }
  }

  if (/^ping(?:\s+.*)?$/i.test(command)) {
    const target = command.split(/\s+/)[1] ?? ''
    if (!isValidIpv4(target)) return { config, output: '% Adresse IPv4 invalide.' }
    const ownAddress = deviceInterfaces(config, device).some(
      ([, iface]) => iface.ip === target && iface.adminUp,
    )
    const reachable = ownAddress || pingFrom(runtime, device, target)
    return {
      config,
      output: reachable
        ? `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${target}, timeout is 2 seconds:\n!!!!!\nSuccess rate is 100 percent (5/5), round-trip min/avg/max = 1/2/4 ms`
        : `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${target}, timeout is 2 seconds:\n.....\nSuccess rate is 0 percent (0/5)`,
    }
  }
  return { config, output: `% Commande inconnue : ${command}. Tapez « ? » pour l’aide.` }
}

function runPcCommand(
  host: HostConfig,
  device: DeviceId,
  rawCommand: string,
  runtime: Runtime,
): PcResult {
  const command = rawCommand.trim().replace(/\s+/g, ' ')
  const lower = command.toLowerCase()
  if (!command) return { output: '' }
  if (lower === '?' || lower === 'help') {
    return {
      output: 'Commandes disponibles : ipconfig, ipconfig /all, ipconfig /renew, ipconfig /release, ping <adresse>, nslookup <nom>, curl <url>, cls',
    }
  }
  if (lower === 'cls' || lower === 'clear') return { output: '' }
  if (lower === 'ipconfig' || lower === 'ipconfig /all') {
    if (!host.ip) {
      return { output: 'Windows IP Configuration\n\n   Aucune adresse IPv4 configurée sur ce poste.' }
    }
    const dhcp = host.dhcp ? 'Yes' : 'No'
    return {
      output: [
        'Windows IP Configuration',
        '',
        'Ethernet adapter Ethernet0:',
        '',
        '   Connection-specific DNS Suffix  . : lab.local',
        `   DHCP Enabled. . . . . . . . . . . : ${dhcp}`,
        `   IPv4 Address. . . . . . . . . . . : ${host.ip}`,
        `   Subnet Mask . . . . . . . . . . . : ${host.mask}`,
        `   Default Gateway . . . . . . . . . : ${host.gateway || '(aucune)'}`,
        `   DNS Servers . . . . . . . . . . . : ${host.dns || '(aucun)'}`,
      ].join('\n'),
    }
  }
  if (lower === 'ipconfig /renew' || lower === 'ipconfig/renew') {
    const assigned = dhcpAssignment(runtime, device)
    if (!assigned) {
      return { output: 'DHCP request failed. Aucun serveur DHCP joignable sur ce segment.' }
    }
    return {
      output: `DHCP request successful.\n   IPv4 Address. . . . . . . . . . . : ${assigned.ip}\n   Default Gateway . . . . . . . . . : ${assigned.gateway || '(aucune)'}\n   DNS Servers . . . . . . . . . . . : ${assigned.dns || '(aucun)'}`,
      host: { ...host, ...assigned, services: host.services },
    }
  }
  if (lower === 'ipconfig /release' || lower === 'ipconfig/release') {
    return {
      output: 'Adresse IPv4 libérée.',
      host: { ...host, ip: '', dhcp: false },
    }
  }
  if (/^ping(?:\s+.*)?$/i.test(command)) {
    const target = command.split(/\s+/)[1] ?? ''
    if (!isValidIpv4(target)) {
      return {
        output: `Ping request could not find host ${target || '(vide)'}. Please check the name and try again.`,
      }
    }
    const reachable = target === host.ip || hostPing(runtime, device, target)
    if (!reachable) {
      return {
        output: [
          `Envoi d’une requête 'Ping' ${target} avec 32 octets de données :`,
          'Délai d’attente de la demande dépassé.',
          'Délai d’attente de la demande dépassé.',
          'Délai d’attente de la demande dépassé.',
          'Délai d’attente de la demande dépassé.',
          '',
          `Statistiques Ping pour ${target}:`,
          '    Paquets : envoyés = 4, reçus = 0, perdus = 4 (perte 100%),',
        ].join('\n'),
      }
    }
    return {
      output: [
        `Envoi d’une requête 'Ping' ${target} avec 32 octets de données :`,
        `Réponse de ${target} : octets=32 temps<1ms TTL=128`,
        `Réponse de ${target} : octets=32 temps<1ms TTL=128`,
        `Réponse de ${target} : octets=32 temps<1ms TTL=128`,
        `Réponse de ${target} : octets=32 temps<1ms TTL=128`,
        '',
        `Statistiques Ping pour ${target}:`,
        '    Paquets : envoyés = 4, reçus = 4, perdus = 0 (perte 0%),',
      ].join('\n'),
    }
  }
  if (/^nslookup\s+/i.test(command)) {
    const name = command.split(/\s+/)[1]
    for (const [serverId, serverHost] of Object.entries(runtime.hosts)) {
      if (!serverHost.services?.dns.enabled) continue
      const record = serverHost.services.dns.records.find(
        (item) => item.name.toLowerCase() === name.toLowerCase(),
      )
      if (!record) continue
      if (!hostPing(runtime, device, serverHost.ip)) continue
      return {
        output: `Serveur :   ${serverId.toUpperCase()}\nAddress:  ${serverHost.ip}\n\nNom :    ${record.name}\nAddress:  ${record.ip}`,
      }
    }
    return { output: `*** ${name} : nom introuvable.` }
  }
  if (/^curl\s+/i.test(command)) {
    const url = command.split(/\s+/)[1]
    const match = url?.match(/^http:\/\/(\d{1,3}(?:\.\d{1,3}){3})(\/.*)?$/i)
    if (!match) return { output: 'curl : URL invalide. Exemple : curl http://192.168.1.50/api/devices' }
    const targetIp = match[1]
    const path = match[2] ?? '/'
    const server = Object.entries(runtime.hosts).find(([, value]) => value.ip === targetIp)
    if (!server || !server[1].services?.http.enabled) {
      return { output: `curl: (7) Failed to connect to ${targetIp}` }
    }
    if (!hostPing(runtime, device, targetIp)) {
      return { output: `curl: (7) Failed to connect to ${targetIp}` }
    }
    if (path.includes('/api/devices')) {
      const devices = Object.entries(runtime.configs)
        .filter(([deviceId]) => !isHostDevice(deviceId))
        .map(([deviceId, config]) => ({
          hostname: config.hostname,
          model: DEVICES[deviceId].model,
          interfaces: Object.values(config.interfaces).filter((iface) => iface.ip).length,
        }))
      return {
        output: `HTTP/1.1 200 OK\nContent-Type: application/json\n\n${JSON.stringify({ devices }, null, 2)}`,
        flag: 'apiQuery',
      }
    }
    return {
      output: `HTTP/1.1 200 OK\nContent-Type: text/html\n\n${server[1].services.http.page}`,
    }
  }
  return { output: `'${command}' n’est pas reconnu comme commande interne ou externe.` }
}

function EquipmentIllustration({ device }: { device: DeviceId }) {
  const kind = DEVICES[device].kind
  if (kind === 'router') {
    return (
      <svg className="hardware-art router-art" viewBox="0 0 320 190" role="img" aria-label="Routeur professionnel gris avec ports Ethernet">
        <defs>
          <linearGradient id="router-top" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#e2e4e6" /><stop offset="1" stopColor="#8c949d" /></linearGradient>
          <linearGradient id="router-front" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#424b55" /><stop offset="1" stopColor="#151b22" /></linearGradient>
          <linearGradient id="router-side" x1="0" x2="1"><stop stopColor="#737d87" /><stop offset="1" stopColor="#39424c" /></linearGradient>
          <linearGradient id="router-port" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#10151b" /><stop offset="1" stopColor="#66717b" /></linearGradient>
        </defs>
        <ellipse cx="166" cy="164" rx="125" ry="15" fill="#05090e" opacity=".55" />
        <path d="M37 68 224 34l64 25-190 42Z" fill="url(#router-top)" stroke="#d3d8dc" strokeWidth="2" />
        <path d="m98 101 190-42v57l-190 43Z" fill="url(#router-front)" stroke="#707982" strokeWidth="1.5" />
        <path d="M37 68 98 101v58L37 126Z" fill="url(#router-side)" stroke="#818990" strokeWidth="1.5" />
        <path d="m48 77 39 21v5L48 82Z" fill="#c5cbd0" opacity=".65" />
        <text x="113" y="115" fill="#c5ccd3" fontSize="10" fontFamily="Arial" fontWeight="700" letterSpacing="2">CISCO  ·  ISR 43XX</text>
        <text x="114" y="128" fill="#7e8993" fontSize="6" fontFamily="Arial" letterSpacing="1.2">SECURE ROUTING PLATFORM</text>
        <g fill="#11171d" stroke="#828c95" strokeWidth="1">
          <rect x="114" y="137" width="31" height="18" rx="2" />
          <rect x="151" y="137" width="31" height="18" rx="2" />
          <rect x="188" y="137" width="31" height="18" rx="2" />
          <rect x="225" y="137" width="31" height="18" rx="2" />
        </g>
        <g fill="#55616a">
          <path d="M119 141h21v2h-21zm0 4h21v6h-21z" />
          <path d="M156 141h21v2h-21zm0 4h21v6h-21z" />
          <path d="M193 141h21v2h-21zm0 4h21v6h-21z" />
          <path d="M230 141h21v2h-21zm0 4h21v6h-21z" />
        </g>
        <g fill="#64d39d">
          <circle cx="269" cy="141" r="2.5" /><circle cx="278" cy="141" r="2.5" />
        </g>
        <g fill="#151a20" opacity=".8">
          <path d="m50 93 6 3v3l-6-3zm9 5 6 3v3l-6-3zm9 5 6 3v3l-6-3zm9 5 6 3v3l-6-3z" />
        </g>
        <path d="m39 126 58 31v8l-58-31z" fill="#1e252c" />
        <circle cx="54" cy="123" r="3" fill="#e1b45d" />
        <circle cx="68" cy="131" r="3" fill="#68d19a" />
      </svg>
    )
  }

  if (kind === 'switch') {
    return (
      <svg className="hardware-art switch-art" viewBox="0 0 340 190" role="img" aria-label="Commutateur réseau métallique avec ports Ethernet">
        <defs>
          <linearGradient id="switch-top" x1="0" x2="0.9" y1="0" y2="1"><stop stopColor="#cfd4d8" /><stop offset=".55" stopColor="#737e87" /><stop offset="1" stopColor="#434c55" /></linearGradient>
          <linearGradient id="switch-face" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#39434d" /><stop offset="1" stopColor="#11171d" /></linearGradient>
          <linearGradient id="switch-ear" x1="0" x2="1"><stop stopColor="#929ca4" /><stop offset="1" stopColor="#424b54" /></linearGradient>
        </defs>
        <ellipse cx="169" cy="158" rx="144" ry="16" fill="#05090e" opacity=".52" />
        <path d="M27 67 258 39l50 18-236 34Z" fill="url(#switch-top)" stroke="#b9c1c6" strokeWidth="1.5" />
        <path d="m72 91 236-34v49L72 140Z" fill="url(#switch-face)" stroke="#75808a" strokeWidth="1.5" />
        <path d="M27 67 72 91v49l-45-24Z" fill="#67727b" stroke="#9ba4aa" strokeWidth="1.5" />
        <path d="m33 78 7 4v31l-7-4zm28 15 8 4v33l-8-4z" fill="url(#switch-ear)" />
        <circle cx="37" cy="87" r="2.3" fill="#232a30" /><circle cx="37" cy="106" r="2.3" fill="#232a30" />
        <text x="88" y="105" fill="#d2d7da" fontSize="8" fontFamily="Arial" fontWeight="700" letterSpacing="2">CISCO  ·  CATALYST 2960</text>
        <g fill="#10161b" stroke="#8a959d" strokeWidth=".8">
          <rect x="91" y="113" width="18" height="17" rx="2" /><rect x="113" y="110" width="18" height="17" rx="2" />
          <rect x="135" y="107" width="18" height="17" rx="2" /><rect x="157" y="104" width="18" height="17" rx="2" />
          <rect x="179" y="101" width="18" height="17" rx="2" /><rect x="201" y="98" width="18" height="17" rx="2" />
          <rect x="223" y="95" width="18" height="17" rx="2" /><rect x="245" y="92" width="18" height="17" rx="2" />
          <rect x="267" y="89" width="18" height="17" rx="2" />
        </g>
        <g fill="#6a7780">
          <path d="M94 116h12v2H94zm0 4h12v7H94zm22-7h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12z" />
          <path d="M182 104h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12zm22-7h12v2h-12zm0 4h12v7h-12z" />
        </g>
        <g fill="#57d89a"><circle cx="293" cy="116" r="2.2" /><circle cx="299" cy="115" r="2.2" /></g>
        <path d="m91 135 185-30" stroke="#8c969d" strokeWidth="1" opacity=".5" />
      </svg>
    )
  }

  if (kind === 'server') {
    return (
      <svg className="hardware-art server-art" viewBox="0 0 220 230" role="img" aria-label="Serveur en rack avec baies de stockage">
        <defs>
          <linearGradient id="server-case" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#d9dde0" /><stop offset=".55" stopColor="#8b959d" /><stop offset="1" stopColor="#4a545d" />
          </linearGradient>
          <linearGradient id="server-face" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#3a444d" /><stop offset="1" stopColor="#141a20" />
          </linearGradient>
        </defs>
        <ellipse cx="110" cy="214" rx="86" ry="9" fill="#05090e" opacity=".55" />
        <rect x="34" y="22" width="152" height="184" rx="9" fill="url(#server-case)" stroke="#c8d0d4" strokeWidth="1.5" />
        <rect x="44" y="34" width="132" height="160" rx="5" fill="url(#server-face)" stroke="#6c7780" />
        {[0, 1, 2, 3, 4].map((row) => (
          <g key={row}>
            <rect x="52" y={44 + row * 28} width="116" height="20" rx="3" fill="#1c252c" stroke="#55626b" />
            <rect x="58" y={49 + row * 28} width="64" height="10" rx="2" fill="#2d3a43" />
            <circle cx="146" cy={54 + row * 28} r="2.4" fill={row % 2 ? '#5ddb9c' : '#e1b45d'} />
            <circle cx="156" cy={54 + row * 28} r="2.4" fill="#64d39d" />
          </g>
        ))}
        <rect x="52" y="186" width="34" height="2" rx="1" fill="#55626b" />
        <rect x="92" y="186" width="34" height="2" rx="1" fill="#55626b" />
      </svg>
    )
  }

  return (
    <svg className="hardware-art pc-art" viewBox="0 0 280 230" role="img" aria-label="Poste de travail avec écran, clavier et souris">
      <defs>
        <linearGradient id="monitor-shell" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#e5e7e5" /><stop offset=".7" stopColor="#8e989e" /><stop offset="1" stopColor="#56616b" /></linearGradient>
        <linearGradient id="monitor-screen" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#182838" /><stop offset="1" stopColor="#314b59" /></linearGradient>
        <linearGradient id="desk-top" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#76563f" /><stop offset="1" stopColor="#382c28" /></linearGradient>
      </defs>
      <ellipse cx="145" cy="208" rx="112" ry="11" fill="#05090e" opacity=".5" />
      <path d="M38 169h209l-25 16H53z" fill="url(#desk-top)" />
      <path d="M53 185h10v32H53zm170 0h9v32h-9z" fill="#302b28" />
      <path d="m89 29 107 9v100l-107-8Z" fill="url(#monitor-shell)" stroke="#d2d8d8" strokeWidth="2" />
      <path d="m98 38 88 8v76l-88-7Z" fill="url(#monitor-screen)" />
      <path d="m100 46 55 5" stroke="#71e0bc" strokeWidth="2" opacity=".8" />
      <path d="m100 56 39 4m-39 9 67 6m-67 8 52 5" stroke="#77a8bd" strokeWidth="2" opacity=".6" />
      <circle cx="142" cy="130" r="2.5" fill="#54c991" />
      <path d="m130 137-3 25h34l-7-23z" fill="#707c84" />
      <path d="M119 162h52l9 6h-70z" fill="#b9c0c2" stroke="#e2e5e4" />
      <path d="m74 172 112 4-6 10-109-4z" fill="#bbc1c0" stroke="#e1e3e1" />
      <path d="m85 177 91 4" stroke="#707b80" strokeWidth="1" strokeDasharray="2 3" />
      <path d="M209 170c0-5 5-7 9-5 5 2 6 8 2 12l-7 3c-3-3-4-6-4-10z" fill="#d3d8d7" stroke="#f3f5f2" />
      <path d="M221 171h17" stroke="#d9c2a0" strokeWidth="2" />
    </svg>
  )
}

function TechnicianSprite({ carryingCable }: { carryingCable: boolean }) {
  return (
    <svg className={`technician-sprite ${carryingCable ? 'carrying-cable' : ''}`} viewBox="0 0 74 112" role="img" aria-label="Technicien réseau">
      <ellipse cx="37" cy="104" rx="26" ry="6" fill="#03070b" opacity=".56" />
      <path d="M24 79 21 99c0 3 6 4 9 1l8-18zm24 0 6 19c1 4 7 3 9 0l-7-23z" fill="#26313d" />
      <path d="M22 98c-5 0-8 3-8 7h18l1-5zm33 1 4 5h16c0-5-4-8-10-8z" fill="#121921" />
      <path d="M21 45c3-8 11-12 17-12 9 0 17 6 18 15l-2 31c-9 8-24 8-34 0z" fill="#d99848" stroke="#efbd72" strokeWidth="2" />
      <path d="m20 49-9 15 8 5 10-15m27-4 9 13-7 6-10-13" fill="#d99848" stroke="#efbd72" strokeWidth="2" />
      <path d="M30 45h17l3 26H27z" fill="#324253" />
      <path d="M30 45h17l-2 9H31z" fill="#f3c06e" />
      <path d="M30 59h18v13H29z" fill="#293644" />
      <rect x="33" y="61" width="11" height="7" rx="2" fill="#596979" />
      <path d="M25 25c0-12 6-19 14-19 10 0 15 8 14 20l-4 14H29z" fill="#29333f" />
      <ellipse cx="39" cy="29" rx="13" ry="15" fill="#c9875f" />
      <path d="M27 24c1-11 7-16 15-15 6 1 10 5 11 13-8-2-15-5-20-9z" fill="#1b232d" />
      <path d="M31 29h3m10 0h3" stroke="#26303b" strokeWidth="2" strokeLinecap="round" />
      <path d="M35 37c3 2 6 2 9 0" fill="none" stroke="#814a3d" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M30 19h17l4 4H26z" fill="#e2a04c" />
      <path d="M32 13h12" stroke="#f0c171" strokeWidth="2" strokeLinecap="round" />
      {carryingCable && <path d="M63 61c10 6 7 15 1 18-4 2-8-1-8-5s5-5 7-1" fill="none" stroke="#41c9e8" strokeWidth="3" strokeLinecap="round" />}
    </svg>
  )
}

function modeLabel(mode: DeviceConfig['mode']) {
  if (mode === 'user') return 'Utilisateur'
  if (mode === 'privileged') return 'Privilégié'
  if (mode === 'config') return 'Configuration'
  if (mode === 'interface') return 'Configuration interface'
  if (mode === 'vlan') return 'Configuration VLAN'
  if (mode === 'dhcp') return 'Configuration DHCP'
  if (mode === 'ospf') return 'Configuration OSPF'
  return 'Configuration ligne'
}

function deviceConfigured(device: DeviceId, config: DeviceConfig, host?: HostConfig) {
  const kind = DEVICES[device].kind
  if (kind === 'pc' || kind === 'server') return Boolean(host?.ip)
  if (kind === 'router') {
    return Object.values(config.interfaces).some((iface) => iface.ip && iface.adminUp)
  }
  return (
    config.vlans.some((vlan) => vlan !== '1') ||
    Object.values(config.interfaces).some((iface) => iface.switchportMode === 'trunk' && iface.adminUp)
  )
}

type HostSettingsProps = {
  device: DeviceId
  host: HostConfig
  onHostChange: (field: 'ip' | 'mask' | 'gateway' | 'dns', value: string) => void
  onRequestDhcp: () => void
  onUpdateServices: (updater: (services: ServerServices) => ServerServices) => void
}

function HostSettings({ device, host, onHostChange, onRequestDhcp, onUpdateServices }: HostSettingsProps) {
  const services = host.services
  const record = services?.dns.records[0] ?? { name: '', ip: '' }
  return (
    <div className="host-settings">
      <label className="field-label" htmlFor={`${device}-ip`}>Adresse IP</label>
      <input
        id={`${device}-ip`}
        className="network-input"
        placeholder="192.168.10.10"
        value={host.ip}
        onChange={(event) => onHostChange('ip', event.target.value)}
      />
      <label className="field-label" htmlFor={`${device}-mask`}>Masque de sous-réseau</label>
      <input
        id={`${device}-mask`}
        className="network-input"
        placeholder="255.255.255.0"
        value={host.mask}
        onChange={(event) => onHostChange('mask', event.target.value)}
      />
      <label className="field-label" htmlFor={`${device}-gateway`}>Passerelle par défaut</label>
      <input
        id={`${device}-gateway`}
        className="network-input"
        placeholder="192.168.10.1"
        value={host.gateway}
        onChange={(event) => onHostChange('gateway', event.target.value)}
      />
      <label className="field-label" htmlFor={`${device}-dns`}>Serveur DNS</label>
      <input
        id={`${device}-dns`}
        className="network-input"
        placeholder="192.168.10.2"
        value={host.dns}
        onChange={(event) => onHostChange('dns', event.target.value)}
      />
      {DEVICES[device].kind === 'pc' && (
        <>
          <button className="dhcp-button" type="button" onClick={onRequestDhcp}>
            Obtenir une adresse via DHCP
          </button>
          {host.dhcp && (
            <div className="subnet-info"><span>Adresse obtenue en DHCP</span><b>{host.ip || '—'}</b></div>
          )}
        </>
      )}

      {services && (
        <div className="server-services">
          <div className="inspector-section-label">SERVICES DU SERVEUR</div>
          <label className="service-toggle">
            <input
              type="checkbox"
              checked={services.dhcp.enabled}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: { ...current.dhcp, enabled: event.target.checked },
                }))
              }
            />
            <span>Service DHCP</span>
          </label>
          <div className="service-grid">
            <input
              className="network-input"
              placeholder="Réseau"
              value={services.dhcp.pool.network}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, network: event.target.value },
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="Masque"
              value={services.dhcp.pool.mask}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, mask: event.target.value },
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="Début"
              value={services.dhcp.pool.start}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, start: event.target.value },
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="Fin"
              value={services.dhcp.pool.end}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, end: event.target.value },
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="Passerelle"
              value={services.dhcp.pool.gateway}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, gateway: event.target.value },
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="DNS"
              value={services.dhcp.pool.dns}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dhcp: {
                    ...current.dhcp,
                    pool: { ...current.dhcp.pool, dns: event.target.value },
                  },
                }))
              }
            />
          </div>
          <label className="service-toggle">
            <input
              type="checkbox"
              checked={services.dns.enabled}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dns: { ...current.dns, enabled: event.target.checked },
                }))
              }
            />
            <span>Service DNS</span>
          </label>
          <div className="service-grid">
            <input
              className="network-input"
              placeholder="Nom (srv1.lab)"
              value={record.name}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dns: {
                    ...current.dns,
                    records: [{ ...record, name: event.target.value }],
                  },
                }))
              }
            />
            <input
              className="network-input"
              placeholder="Adresse IP"
              value={record.ip}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  dns: {
                    ...current.dns,
                    records: [{ ...record, ip: event.target.value }],
                  },
                }))
              }
            />
          </div>
          <label className="service-toggle">
            <input
              type="checkbox"
              checked={services.http.enabled}
              onChange={(event) =>
                onUpdateServices((current) => ({
                  ...current,
                  http: { ...current.http, enabled: event.target.checked },
                }))
              }
            />
            <span>Service HTTP (API / page web)</span>
          </label>
        </div>
      )}
    </div>
  )
}

function App() {
  const [activeLabId, setActiveLabId] = useState(LABS[0].id)
  const activeLab = LABS.find((lab) => lab.id === activeLabId) ?? LABS[0]
  // Les labos d'intégration ont besoin de plus de place dans la vue technique.
  const crowdedLab = activeLab.deviceIds.length > 8
  const [runtime, setRuntime] = useState<Runtime>(() => createRuntime(LABS[0]))
  const { configs, hosts, links } = runtime
  const [selectedDevice, setSelectedDevice] = useState<DeviceId>(LABS[0].deviceIds[0])
  const [selectedPort, setSelectedPort] = useState<LinkEnd | null>(null)
  const [activeDevice, setActiveDevice] = useState<DeviceId | null>(null)
  const [player, setPlayer] = useState<PlayerPosition>({ ...LABS[0].startPosition, facing: 'right' })
  const [legacyMode, setLegacyMode] = useState(false)
  const [activeMission, setActiveMission] = useState(0)
  const [completedByLab, setCompletedByLab] = useState<Record<string, number[]>>(
    () => loadProgress().completedByLab,
  )
  const [selectedQuizAnswer, setSelectedQuizAnswer] = useState<number | null>(null)
  const [terminalInput, setTerminalInput] = useState('')
  const [history, setHistory] = useState<ConsoleEntry[]>([])
  const [notice, setNotice] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(() => loadProgress().elapsedSeconds)
  const [linkPositions, setLinkPositions] = useState<LinkPosition[]>([])
  const boardRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<HTMLDivElement>(null)
  // Directions actuellement maintenues et minuteur de déplacement continu.
  const heldDirections = useRef<Set<MoveDirection>>(new Set())
  const repeatTimer = useRef<number | null>(null)
  // Historique des commandes saisies (flèche haut/bas) et brouillon en cours.
  const commandHistory = useRef<string[]>([])
  const historyCursor = useRef<number | null>(null)
  const historyDraft = useRef('')
  const activeConfig = configs[selectedDevice] ?? createDeviceConfig(selectedDevice)
  const selectedHost = hosts[selectedDevice]
  const completedMissions = completedByLab[activeLab.id] ?? []
  const activeMissionData = activeLab.missions[activeMission] ?? activeLab.missions[0]
  const missionCtx = missionContext(runtime)
  const missionConditions = activeLab.missions.map((mission, index) =>
    mission.kind === 'quiz'
      ? index === activeMission && selectedQuizAnswer === mission.correctAnswer
      : Boolean(mission.check?.(missionCtx)),
  )
  const objectiveProgress = missionConditions[activeMission] ? 1 : 0
  const configuredHosts = activeLab.deviceIds.filter((device) => hosts[device]?.ip)
  const gatewaysReachable = configuredHosts.every((device) => {
    const host = hosts[device]
    return !host.gateway || missionCtx.hostPing(device, host.gateway)
  })
  const hostsTalkToEachOther =
    configuredHosts.length < 2 ||
    configuredHosts.some((device, index) =>
      configuredHosts
        .slice(index + 1)
        .some((other) => missionCtx.hostPing(device, hosts[other].ip)),
    )
  const networkOnline =
    configuredHosts.length > 0 && gatewaysReachable && hostsTalkToEachOther
  // Le dispositif interactif est le plus proche (et non le premier de la liste).
  const nearbyDevice =
    activeLab.deviceIds
      .flatMap((device) => {
        const position = activeLab.positions[device]
        if (!position) return []
        const overlap = deviceOverlap(
          player.x,
          player.y,
          position,
          DEVICES[device].kind,
          INTERACT_MARGIN,
        )
        return overlap < 1 ? [{ device, overlap }] : []
      })
      .sort((a, b) => a.overlap - b.overlap)[0]?.device ?? null
  const elapsedTime = [
    Math.floor(elapsedSeconds / 3600),
    Math.floor((elapsedSeconds % 3600) / 60),
    elapsedSeconds % 60,
  ]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  const totalMissions = LABS.reduce((sum, lab) => sum + lab.missions.length, 0)
  const totalCompleted = Object.values(completedByLab).reduce((sum, list) => sum + list.length, 0)

  // Déplace le technicien sur chaque axe indépendamment : si un axe est bloqué,
  // l'autre glisse quand même le long de l'obstacle (fini les coins qui coincent).
  const stepPlayer = useCallback(
    (dx: number, dy: number) => {
      setPlayer((current) => {
        const blockedAt = (x: number, y: number) =>
          activeLab.deviceIds.some((device) => {
            const position = activeLab.positions[device]
            return Boolean(position && deviceOverlap(x, y, position, DEVICES[device].kind) < 1)
          })
        // Si le joueur est déjà à l'intérieur d'une empreinte (mauvaise position de
        // départ), on le laisse s'en échapper au lieu de le bloquer définitivement.
        const escaping = blockedAt(current.x, current.y)
        const nextX = Math.max(7, Math.min(93, current.x + dx))
        const nextY = Math.max(18, Math.min(88, current.y + dy))

        let x = current.x
        let y = current.y
        if (dx !== 0 && (escaping || !blockedAt(nextX, y))) x = nextX
        if (dy !== 0 && (escaping || !blockedAt(x, nextY))) y = nextY

        if (x === current.x && y === current.y) return current
        let facing = current.facing
        if (x !== current.x) facing = x < current.x ? 'left' : 'right'
        else if (y !== current.y) facing = y < current.y ? 'up' : 'down'
        return { x, y, facing }
      })
    },
    [activeLab],
  )

  const movePlayer = useCallback(
    (direction: MoveDirection) => {
      const dx = direction === 'left' ? -MOVE_STEP_X : direction === 'right' ? MOVE_STEP_X : 0
      const dy = direction === 'up' ? -MOVE_STEP_Y : direction === 'down' ? MOVE_STEP_Y : 0
      stepPlayer(dx, dy)
    },
    [stepPlayer],
  )

  const interactWithNearby = useCallback(() => {
    if (activeDevice) {
      setActiveDevice(null)
    } else if (nearbyDevice) {
      setActiveDevice(nearbyDevice)
      setSelectedDevice(nearbyDevice)
    } else {
      setNotice('Approchez-vous d’un équipement pour interagir avec lui.')
    }
  }, [activeDevice, nearbyDevice])

  const selectMission = (index: number) => {
    setActiveMission(index)
    setSelectedQuizAnswer(null)
  }

  const loadLab = (labId: string) => {
    const lab = LABS.find((item) => item.id === labId) ?? LABS[0]
    setActiveLabId(lab.id)
    setRuntime(createRuntime(lab))
    setSelectedDevice(lab.deviceIds[0])
    setSelectedPort(null)
    setActiveDevice(null)
    setActiveMission(0)
    setSelectedQuizAnswer(null)
    setHistory([])
    setTerminalInput('')
    commandHistory.current = []
    historyCursor.current = null
    setLinkPositions([])
    setPlayer({ ...lab.startPosition, facing: 'right' })
    setNotice(`Labo « ${lab.title} » chargé.`)
  }

  const resetLab = () => {
    setRuntime(createRuntime(activeLab))
    setSelectedDevice(activeLab.deviceIds[0])
    setSelectedPort(null)
    setActiveDevice(null)
    setActiveMission(0)
    setSelectedQuizAnswer(null)
    setHistory([])
    setTerminalInput('')
    commandHistory.current = []
    historyCursor.current = null
    setLinkPositions([])
    setPlayer({ ...activeLab.startPosition, facing: 'right' })
    setNotice('Le laboratoire a été réinitialisé.')
  }

  // Efface définitivement la progression enregistrée (missions et chrono).
  const resetProgress = () => {
    if (!window.confirm('Effacer toute la progression enregistrée (missions validées et chrono) ?')) return
    setCompletedByLab({})
    setElapsedSeconds(0)
    commandHistory.current = []
    historyCursor.current = null
    try {
      window.localStorage.removeItem(PROGRESS_STORAGE_KEY)
    } catch {
      // Stockage indisponible : la remise à zéro en mémoire suffit.
    }
    setNotice('Progression effacée. Vous repartez de zéro.')
  }

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight
  }, [history])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    const timer = window.setInterval(() => setElapsedSeconds((current) => current + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Enregistre missions validées et chrono à chaque changement.
  useEffect(() => {
    saveProgress({ completedByLab, elapsedSeconds })
  }, [completedByLab, elapsedSeconds])

  useEffect(() => {
    const updateLinks = () => {
      const board = boardRef.current
      if (!board) return
      const bounds = board.getBoundingClientRect()
      const points = links.flatMap((link) => {
        const start = board.querySelector<HTMLElement>(`[data-port="${link.a.device}-${link.a.port}"]`)
        const end = board.querySelector<HTMLElement>(`[data-port="${link.b.device}-${link.b.port}"]`)
        if (!start || !end) return []
        const startBounds = start.getBoundingClientRect()
        const endBounds = end.getBoundingClientRect()
        return [{
          id: link.id,
          x1: startBounds.left + startBounds.width / 2 - bounds.left,
          y1: startBounds.top + startBounds.height / 2 - bounds.top,
          x2: endBounds.left + endBounds.width / 2 - bounds.left,
          y2: endBounds.top + endBounds.height / 2 - bounds.top,
        }]
      })
      setLinkPositions(points)
    }
    updateLinks()
    const resizeObserver = new ResizeObserver(updateLinks)
    if (boardRef.current) resizeObserver.observe(boardRef.current)
    window.addEventListener('resize', updateLinks)
    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', updateLinks)
    }
  }, [links, legacyMode])

  useEffect(() => {
    const stopRepeating = () => {
      if (repeatTimer.current !== null) {
        window.clearInterval(repeatTimer.current)
        repeatTimer.current = null
      }
    }
    // Un pas à chaque tick tant qu'une ou deux touches restent enfoncées.
    // Deux axes simultanés donnent un déplacement diagonal.
    const tick = () => {
      const held = heldDirections.current
      if (held.size === 0) {
        stopRepeating()
        return
      }
      let dx = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0)
      let dy = (held.has('down') ? 1 : 0) - (held.has('up') ? 1 : 0)
      if (dx === 0 && dy === 0) return
      if (dx !== 0 && dy !== 0) {
        dx *= DIAGONAL_FACTOR
        dy *= DIAGONAL_FACTOR
      }
      stepPlayer(dx * MOVE_STEP_X, dy * MOVE_STEP_Y)
    }
    const startRepeating = () => {
      if (repeatTimer.current !== null) return
      tick()
      repeatTimer.current = window.setInterval(tick, MOVE_TICK_MS)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (legacyMode) return
      const key = event.key.toLowerCase()
      if (key === 'escape') {
        setActiveDevice(null)
        if (selectedPort) setSelectedPort(null)
        return
      }
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      if (key === 'e') {
        event.preventDefault()
        interactWithNearby()
        return
      }
      const direction = KEY_DIRECTIONS[key]
      if (!direction || activeDevice) return
      event.preventDefault()
      heldDirections.current.add(direction)
      startRepeating()
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      const direction = KEY_DIRECTIONS[event.key.toLowerCase()]
      if (!direction) return
      heldDirections.current.delete(direction)
      if (heldDirections.current.size === 0) stopRepeating()
    }
    const handleBlur = () => {
      heldDirections.current.clear()
      stopRepeating()
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
      heldDirections.current.clear()
      stopRepeating()
    }
  }, [activeDevice, interactWithNearby, legacyMode, selectedPort, stepPlayer])

  const handlePortClick = (end: LinkEnd) => {
    if (!selectedPort) {
      const occupied = links.some(
        (link) =>
          (link.a.device === end.device && link.a.port === end.port) ||
          (link.b.device === end.device && link.b.port === end.port),
      )
      if (occupied) {
        setNotice('Ce port est déjà connecté. Supprimez son câble pour le réutiliser.')
        return
      }
      setSelectedPort(end)
      setActiveDevice(null)
      setNotice(`Port ${DEVICES[end.device].label} ${end.port} sélectionné. Choisissez un second port.`)
      return
    }
    if (selectedPort.device === end.device) {
      setNotice('Un câble doit relier deux équipements différents.')
      return
    }
    const occupied = links.some((link) =>
      [link.a, link.b].some((port) => port.device === end.device && port.port === end.port),
    )
    if (occupied) {
      setNotice('Ce port est déjà connecté. Choisissez un port libre.')
      return
    }
    const link: Link = {
      id: `${selectedPort.device}-${selectedPort.port}-${end.device}-${end.port}`,
      a: selectedPort,
      b: end,
    }
    setRuntime((current) => ({ ...current, links: [...current.links, link] }))
    setSelectedPort(null)
    setActiveDevice(null)
    setNotice(`Câble connecté : ${DEVICES[link.a.device].label} ${link.a.port} ↔ ${DEVICES[link.b.device].label} ${link.b.port}`)
  }

  const handleCommand = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const command = terminalInput.trim()
    if (!command) return
    // Mémorise la commande pour la rappeler avec la flèche haut.
    commandHistory.current = [...commandHistory.current.slice(-99), command]
    historyCursor.current = null
    if (isHostDevice(selectedDevice)) {
      const result = runPcCommand(hosts[selectedDevice], selectedDevice, command, runtime)
      setRuntime((current) => {
        let next = current
        if (result.host) {
          next = { ...next, hosts: { ...next.hosts, [selectedDevice]: result.host } }
        }
        if (result.flag) {
          next = { ...next, flags: { ...next.flags, [result.flag]: true } }
        }
        return next
      })
      setHistory((entries) => [
        ...entries,
        { prompt: `${configs[selectedDevice].hostname}>`, command, output: result.output },
      ])
      setTerminalInput('')
      return
    }
    const prompt = getPrompt(activeConfig)
    const result = runIosCommand(activeConfig, selectedDevice, command, runtime, elapsedSeconds)
    setRuntime((current) => ({
      ...current,
      configs: { ...current.configs, [selectedDevice]: result.config },
    }))
    setHistory((entries) => [...entries, { prompt, command, output: result.output }])
    setTerminalInput('')
  }

  // Toute frappe manuelle repart de la fin de l'historique.
  const handleTerminalChange = (value: string) => {
    historyCursor.current = null
    setTerminalInput(value)
  }

  const handleTerminalKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Tab') {
      event.preventDefault()
      const candidates = isHostDevice(selectedDevice)
        ? PC_COMMANDS
        : IOS_COMMANDS[activeConfig.mode] ?? []
      setTerminalInput((current) => completeCommandLine(current, candidates))
      return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const commands = commandHistory.current
    if (commands.length === 0) return

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      const index = historyCursor.current
      let nextIndex: number
      if (index === null || commands[index] !== terminalInput) {
        // Première remontée (ou saisie modifiée) : on part de la plus récente.
        historyDraft.current = terminalInput
        nextIndex = commands.length - 1
      } else {
        nextIndex = Math.max(index - 1, 0)
      }
      historyCursor.current = nextIndex
      setTerminalInput(commands[nextIndex])
      return
    }

    if (historyCursor.current === null) return
    event.preventDefault()
    if (historyCursor.current < commands.length - 1) {
      historyCursor.current += 1
      setTerminalInput(commands[historyCursor.current])
    } else {
      historyCursor.current = null
      setTerminalInput(historyDraft.current)
    }
  }

  const verifyMission = () => {
    if (missionConditions[activeMission]) {
      setCompletedByLab((current) => {
        const list = current[activeLab.id] ?? []
        return list.includes(activeMission)
          ? current
          : { ...current, [activeLab.id]: [...list, activeMission] }
      })
      const answer = activeMissionData.answers?.[activeMissionData.correctAnswer ?? -1]
      setNotice(
        activeMissionData.success ??
          answer?.explanation ??
          `Mission ${activeMission + 1} validée. Excellent travail !`,
      )
      return
    }
    if (activeMissionData.kind === 'quiz' && selectedQuizAnswer !== null) {
      setNotice('Pas tout à fait. Relisez l’indice et réessayez.')
      return
    }
    setNotice(activeMissionData.hint)
  }

  const disconnectPort = (device: DeviceId, port: string) => {
    setRuntime((current) => ({
      ...current,
      links: current.links.filter(
        (link) => ![link.a, link.b].some((end) => end.device === device && end.port === port),
      ),
    }))
    setNotice(`Câble retiré du port ${DEVICES[device].label} ${port}.`)
  }

  const updateHost = (field: 'ip' | 'mask' | 'gateway' | 'dns', value: string) => {
    setRuntime((current) => ({
      ...current,
      hosts: {
        ...current.hosts,
        [selectedDevice]: { ...current.hosts[selectedDevice], [field]: value, dhcp: false },
      },
    }))
  }

  const requestDhcp = () => {
    const assigned = dhcpAssignment(runtime, selectedDevice)
    if (!assigned) {
      setNotice('Aucun serveur DHCP joignable sur ce segment. Vérifiez le service DHCP et le câblage.')
      return
    }
    setRuntime((current) => ({
      ...current,
      hosts: { ...current.hosts, [selectedDevice]: assigned },
    }))
    setNotice(`Adresse ${assigned.ip} obtenue via DHCP.`)
  }

  const updateServices = (updater: (services: ServerServices) => ServerServices) => {
    setRuntime((current) => {
      const host = current.hosts[selectedDevice]
      if (!host?.services) return current
      return {
        ...current,
        hosts: {
          ...current.hosts,
          [selectedDevice]: { ...host, services: updater(host.services) },
        },
      }
    })
  }

  const hostSettingsProps = {
    device: selectedDevice,
    host: selectedHost ?? { ip: '', mask: '255.255.255.0', gateway: '', dns: '', dhcp: false, services: null },
    onHostChange: updateHost,
    onRequestDhcp: requestDhcp,
    onUpdateServices: updateServices,
  }

  return legacyMode ? (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark"><Network size={20} strokeWidth={2.2} /></div>
          <span className="brand-name">net<span>lab</span></span>
          <span className="brand-divider" />
          <span className="workspace-label">ACADEMY</span>
        </div>
        <div className="topbar-center">
          <span className="breadcrumb-muted">Mes laboratoires</span>
          <ChevronRight size={14} />
          <span>{activeLab.domain}</span>
          <span className="lab-live"><span /> LAB EN DIRECT</span>
        </div>
        <div className="topbar-actions">
          <button className="game-mode-switch" onClick={() => setLegacyMode(false)}><Gamepad2 size={14} /> Retour au jeu</button>
          <button className="icon-button help-button" aria-label="Aide" onClick={() => setNotice('Choisissez un labo dans la liste, puis configurez les équipements depuis la console IOS.')}>
            <CircleHelp size={17} />
          </button>
          <div className="user-avatar">KL</div>
          <span className="user-name">Karma</span>
          <ChevronDown size={14} className="muted-icon" />
        </div>
      </header>

      <div className="workspace">
        <aside className="left-sidebar">
          <div className="sidebar-primary">
            <button className="sidebar-link"><House size={17} /><span>Accueil</span></button>
            <button className="sidebar-link active"><Network size={17} /><span>Laboratoires</span><span className="active-indicator" /></button>
            <button className="sidebar-link"><BookOpen size={17} /><span>Parcours CCNA</span></button>
          </div>
          <div className="sidebar-divider" />
          <div className="sidebar-section-heading">VOTRE PARCOURS</div>
          <div className="course-card">
            <div className="course-icon"><GraduationCap size={17} /></div>
            <div><strong>CCNA 200-301</strong><small>6 domaines + 3 projets</small></div>
            <ChevronRight size={14} className="muted-icon" />
          </div>
          <div className="sidebar-section-heading mission-menu-heading">LABORATOIRES CCNA</div>
          <select
            className="chapter-select legacy-chapter-select"
            aria-label="Laboratoire CCNA"
            value={activeLab.id}
            onChange={(event) => { loadLab(event.target.value); event.currentTarget.blur() }}
          >
            {LABS.map((lab) => (
              <option key={lab.id} value={lab.id}>{lab.domain} · {lab.title}</option>
            ))}
          </select>
          <div className="mission-nav">
            {activeLab.missions.map((mission, index) => (
              <button
                key={mission.title}
                className={`mission-nav-item ${activeMission === index ? 'selected' : ''}`}
                onClick={() => selectMission(index)}
              >
                <span className={`mission-nav-number ${completedMissions.includes(index) ? 'done' : ''}`}>
                  {completedMissions.includes(index) ? <Check size={12} /> : `0${index + 1}`}
                </span>
                <span>{mission.title}</span>
                {activeMission === index && <ChevronRight size={14} className="mission-nav-chevron" />}
              </button>
            ))}
          </div>
          <div className="sidebar-spacer" />
          <div className="progress-card">
            <div className="progress-card-top"><span>PROGRESSION CCNA</span><Sparkles size={14} /></div>
            <strong>{Math.round((totalCompleted / totalMissions) * 100)}<small>%</small></strong>
            <div className="progress-track"><span style={{ width: `${(totalCompleted / totalMissions) * 100}%` }} /></div>
            <p>{totalCompleted} mission{totalCompleted > 1 ? 's' : ''} sur {totalMissions} terminée{totalCompleted > 1 ? 's' : ''}</p>
          </div>
          <button className="sidebar-link support-link"><CircleHelp size={16} /><span>Centre d’aide</span></button>
          <div className="sidebar-footer">Netlab v2.0 <span>•</span> Environnement local</div>
        </aside>

        <main className="main-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" /> CCNA 200-301 <span className="eyebrow-separator">/</span> {activeLab.domain.toUpperCase()}</div>
              <h1>{activeLab.title}</h1>
              <p>{activeLab.subtitle}</p>
            </div>
            <div className="heading-actions">
              <div className="difficulty-pill"><span /> {activeLab.difficulty}</div>
              <button className="reset-button" onClick={resetLab}><RotateCcw size={14} /> Réinitialiser</button>
              <button className="reset-button" onClick={resetProgress}><Trash2 size={14} /> Effacer la progression</button>
            </div>
          </div>

          <div className="stats-row">
            <div className="stat-card">
              <div className="stat-icon devices"><Cpu size={16} /></div>
              <div><span>ÉQUIPEMENTS</span><strong>{String(activeLab.deviceIds.length).padStart(2, '0')} <small>simulés</small></strong></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon connections"><Cable size={16} /></div>
              <div><span>CONNEXIONS</span><strong>{(links.length * 2).toString().padStart(2, '0')} <small>ports utilisés</small></strong></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon status"><Activity size={16} /></div>
              <div><span>ÉTAT DU RÉSEAU</span><strong className={networkOnline ? 'network-ok' : 'network-wait'}><i />{networkOnline ? 'Opérationnel' : 'En attente'}</strong></div>
            </div>
            <div className="stat-card timer-stat">
              <div className="stat-icon timer"><Clock3 size={16} /></div>
              <div><span>TEMPS ÉCOULÉ</span><strong>{elapsedTime}</strong></div>
            </div>
          </div>

          <section className="topology-panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title-row"><h2>Topologie du réseau</h2><span className="editable-badge"><span /> MODIFIABLE</span></div>
                <p>Cliquez sur deux ports pour créer une connexion.</p>
              </div>
              <div className="panel-actions">
                <button className="tool-button" onClick={() => setNotice('Cliquez sur un port libre, puis sur un port d’un autre équipement pour relier les deux.')}>
                  <CircleHelp size={15} /> Guide
                </button>
              </div>
            </div>
            <div className={`topology-board${crowdedLab ? ' topology-board-large' : ''}`} ref={boardRef}>
              <div className="board-grid" />
              <div className="board-label board-label-left"><span /> ZONE {activeLab.domain.toUpperCase()}</div>
              <div className="board-label board-label-right"><Wifi size={13} /> RÉSEAU LOCAL</div>
              <svg className="cable-layer" aria-hidden="true">
                {linkPositions.map((line) => {
                  const middle = (line.x1 + line.x2) / 2
                  return (
                    <g key={line.id}>
                      <path className="cable-shadow" d={`M ${line.x1} ${line.y1} C ${middle} ${line.y1}, ${middle} ${line.y2}, ${line.x2} ${line.y2}`} />
                      <path className="cable-line" d={`M ${line.x1} ${line.y1} C ${middle} ${line.y1}, ${middle} ${line.y2}, ${line.x2} ${line.y2}`} />
                      <circle className="cable-end" cx={line.x1} cy={line.y1} r="4" />
                      <circle className="cable-end" cx={line.x2} cy={line.y2} r="4" />
                    </g>
                  )
                })}
              </svg>
              <div className="topology-nodes">
                {activeLab.deviceIds.map((device) => (
                  <DeviceCard
                    key={device}
                    id={device}
                    title={configs[device].hostname}
                    model={DEVICES[device].model}
                    ports={DEVICES[device].ports}
                    selectedPort={selectedPort}
                    links={links}
                    onPortClick={handlePortClick}
                    onSelect={() => setSelectedDevice(device)}
                    isSelected={selectedDevice === device}
                    isConfigured={deviceConfigured(device, configs[device], hosts[device])}
                  />
                ))}
              </div>
              {links.length === 0 && (
                <div className="empty-link-hint"><Cable size={15} /> Aucun câble connecté <span>Reliez deux ports pour commencer</span></div>
              )}
            </div>
            <div className="topology-legend">
              <div className="legend-state"><span className="legend-dot green" /> Interface active <span className="legend-separator">·</span><span className="legend-dot gray" /> Interface inactive</div>
              <button className="link-count-button" onClick={() => links.length ? setNotice(`${links.length} câble${links.length > 1 ? 's' : ''} connecté${links.length > 1 ? 's' : ''}. Cliquez sur une croix pour le retirer.`) : setNotice('Aucun câble : sélectionnez un port puis son port de destination.')}>
                <Cable size={13} /> {links.length} câble{links.length > 1 ? 's' : ''} connecté{links.length > 1 ? 's' : ''}
              </button>
            </div>
            {links.length > 0 && (
              <div className="connection-list">
                {links.map((link) => (
                  <div className="connection-chip" key={link.id}>
                    <span className="connection-led" />
                    {DEVICES[link.a.device].label}<b>{link.a.port}</b>
                    <ArrowRight size={12} />
                    {DEVICES[link.b.device].label}<b>{link.b.port}</b>
                    <button aria-label="Supprimer le câble" onClick={() => { setRuntime((current) => ({ ...current, links: current.links.filter((item) => item.id !== link.id) })) }}><X size={12} /></button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="console-panel">
            <div className="console-heading">
              <div className="console-title"><div className="terminal-icon"><Terminal size={15} /></div><h2>Console IOS</h2><span className="console-connection"><span /> SESSION ACTIVE</span></div>
              <div className="console-controls">
                <label htmlFor="device-select">ÉQUIPEMENT</label>
                <div className="select-wrap">
                  <select id="device-select" value={selectedDevice} onChange={(event) => setSelectedDevice(event.target.value)}>
                    {activeLab.deviceIds.map((device) => (
                      <option key={device} value={device}>{configs[device].hostname} · {DEVICES[device].model}</option>
                    ))}
                  </select>
                  <ChevronDown size={13} />
                </div>
                <button className="console-icon-button" aria-label="Effacer la console" onClick={() => setHistory([])}><RotateCcw size={14} /></button>
                <button className="console-icon-button" aria-label="Fermer la console" onClick={() => setNotice('La console est intégrée au laboratoire et reste disponible pendant la mission.')}><X size={15} /></button>
              </div>
            </div>
            <div className="console-screen" ref={terminalRef}>
              <div className="console-welcome"><span className="console-prompt">NETLAB</span> — Console simulée. Tapez <code>?</code> pour afficher l’aide.</div>
              {history.length === 0 && (
                <div className="console-first-line">
                  <span>{isHostDevice(selectedDevice) ? `${configs[selectedDevice].hostname}>` : getPrompt(activeConfig)}</span>
                  <span className="cursor-block" />
                </div>
              )}
              {history.map((entry, index) => (
                <div className="console-entry" key={`${index}-${entry.command}`}>
                  <div><span className="console-prompt">{entry.prompt}</span> {entry.command}</div>
                  {entry.output && <pre>{entry.output}</pre>}
                </div>
              ))}
              <form className="console-input-row" onSubmit={handleCommand}>
                <span className="console-prompt">{isHostDevice(selectedDevice) ? `${configs[selectedDevice].hostname}>` : getPrompt(activeConfig)}</span>
                <input
                  aria-label="Commande"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={isHostDevice(selectedDevice) ? 'Saisir une commande (ipconfig, ping…)' : 'Saisir une commande IOS…'}
                  value={terminalInput}
                  onChange={(event) => handleTerminalChange(event.target.value)}
                  onKeyDown={handleTerminalKeyDown}
                />
                <button aria-label="Exécuter la commande" type="submit" disabled={!terminalInput.trim()}><Send size={14} /></button>
              </form>
            </div>
            <div className="console-footer">
              <span><span className="shortcut-key">↵</span> Entrée · <span className="shortcut-key">Tab</span> complète · <span className="shortcut-key">↑</span> historique</span>
              <span>{isHostDevice(selectedDevice) ? 'Poste / serveur' : `IOS 15.2 · Mode <b>${modeLabel(activeConfig.mode)}</b>`}</span>
            </div>
          </section>
          <footer className="main-footer"><span><LockKeyhole size={12} /> Environnement de simulation isolé</span><span>Netlab Academy <span className="footer-dot">·</span> Fait pour apprendre</span></footer>
        </main>

        <aside className="right-sidebar">
          <section className="mission-panel">
            <div className="right-panel-header">
              <div className="right-heading-icon"><GraduationCap size={17} /></div>
              <div><div className="right-kicker">MISSION {String(activeMission + 1).padStart(2, '0')} <span>·</span> {activeLab.domain.split('.')[0]}</div><h2>{activeMissionData.title}</h2></div>
              <button className="more-button" aria-label="Informations sur la mission" onClick={() => setNotice('Cette mission couvre les objectifs du programme CCNA 200-301.')}>···</button>
            </div>
            <div className="mission-divider" />
            <div className="mission-description">{activeMissionData.description}</div>
            <div className="objective-heading"><span>OBJECTIF</span><span>{objectiveProgress} / 1</span></div>
            <div className="objective-track"><span className={objectiveProgress ? 'complete' : ''} /></div>
            <div className={`objective-row ${objectiveProgress ? 'objective-done' : ''}`}>
              <span className="objective-check">{objectiveProgress ? <Check size={12} /> : <span />}</span>
              {activeMissionData.objective}
            </div>
            {activeMissionData.kind === 'quiz' && (
              <div className="mission-quiz-options" role="group" aria-label={activeMissionData.question}>
                <strong>{activeMissionData.question}</strong>
                {activeMissionData.answers?.map((answer, index) => (
                  <button
                    key={answer.label}
                    className={selectedQuizAnswer === index ? 'selected' : ''}
                    aria-pressed={selectedQuizAnswer === index}
                    onClick={() => setSelectedQuizAnswer(index)}
                  >
                    {answer.label}
                  </button>
                ))}
              </div>
            )}
            <button className={`verify-button ${missionConditions[activeMission] ? 'ready' : ''}`} onClick={verifyMission}>
              {completedMissions.includes(activeMission) ? <><CheckCircle2 size={15} /> Mission terminée</> : <><ShieldCheck size={15} /> Vérifier la mission</>}
              {!completedMissions.includes(activeMission) && <ArrowRight size={15} />}
            </button>
            <button className="hint-button" onClick={() => setNotice(activeMissionData.hint)}>
              <Lightbulb size={15} /> Besoin d’un indice ? <ChevronRight size={14} />
            </button>
          </section>

          <section className="device-inspector">
            <div className="inspector-heading">
              <div className={`inspector-device-icon ${DEVICES[selectedDevice].kind}`}>
                {DEVICES[selectedDevice].kind === 'router' ? <Router size={15} /> : DEVICES[selectedDevice].kind === 'switch' ? <Server size={15} /> : <Cpu size={15} />}
              </div>
              <div><span>{DEVICES[selectedDevice].kind.toUpperCase()}</span><h3>{configs[selectedDevice].hostname}</h3></div>
              <span className="inspector-online"><i /> ACTIF</span>
            </div>
            <div className="inspector-separator" />
            {isHostDevice(selectedDevice) ? (
              selectedHost ? (
                <>
                  <div className="inspector-section-label">CONFIGURATION IPv4</div>
                  <HostSettings {...hostSettingsProps} />
                </>
              ) : null
            ) : (
              <>
                <div className="inspector-section-label">INTERFACES RÉSEAU</div>
                {Object.entries(activeConfig.interfaces).map(([port, config]) => {
                  const connected = links.some((link) =>
                    [link.a, link.b].some((end) => end.device === selectedDevice && end.port === (config.parent || port)),
                  )
                  return (
                    <div className="interface-row" key={port}>
                      <span className={`interface-led ${config.adminUp && connected ? 'up' : ''}`} />
                      <span>{port}</span>
                      <span className="interface-ip">{config.ip || (isSwitchDevice(selectedDevice) ? `VLAN ${config.accessVlan}` : 'Non configurée')}</span>
                      <span className={`interface-state ${config.adminUp ? 'state-up' : ''}`}>{config.adminUp ? 'UP' : 'DOWN'}</span>
                    </div>
                  )
                })}
                <div className="inspector-note"><Terminal size={13} /> Configurez les interfaces depuis la console IOS.</div>
              </>
            )}
          </section>

          <section className="quick-reference">
            <div className="quick-reference-title"><Command size={15} /><h3>Aide-mémoire IOS</h3><span>CCNA</span></div>
            <div className="command-list">
              <button onClick={() => { setSelectedDevice(activeLab.deviceIds.find((device) => !isHostDevice(device)) ?? activeLab.deviceIds[0]); setTerminalInput('enable') }}><code>enable</code><span>Mode privilégié</span><ChevronRight size={13} /></button>
              <button onClick={() => { setSelectedDevice(activeLab.deviceIds.find((device) => !isHostDevice(device)) ?? activeLab.deviceIds[0]); setTerminalInput('show ip interface brief') }}><code>show ip int brief</code><span>État des interfaces</span><ChevronRight size={13} /></button>
              <button onClick={() => { const sw = activeLab.deviceIds.find((device) => isSwitchDevice(device)); if (sw) { setSelectedDevice(sw); setTerminalInput('show vlan brief') } }}><code>show vlan brief</code><span>Liste des VLAN</span><ChevronRight size={13} /></button>
              <button onClick={() => { const sw = activeLab.deviceIds.find((device) => isSwitchDevice(device)); if (sw) { setSelectedDevice(sw); setTerminalInput('show interfaces trunk') } }}><code>show interfaces trunk</code><span>État des trunks</span><ChevronRight size={13} /></button>
              <button onClick={() => { const r = activeLab.deviceIds.find((device) => isRouterDevice(device)); if (r) { setSelectedDevice(r); setTerminalInput('show running-config') } }}><code>show running-config</code><span>Configuration active</span><ChevronRight size={13} /></button>
              <button onClick={() => { const r = activeLab.deviceIds.find((device) => isRouterDevice(device)); if (r) { setSelectedDevice(r); setTerminalInput('show ip route') } }}><code>show ip route</code><span>Table de routage</span><ChevronRight size={13} /></button>
              <button onClick={() => { const r = activeLab.deviceIds.find((device) => isRouterDevice(device)); if (r) { setSelectedDevice(r); setTerminalInput('show ip ospf neighbor') } }}><code>show ip ospf neighbor</code><span>Voisins OSPF</span><ChevronRight size={13} /></button>
              <button onClick={() => { const r = activeLab.deviceIds.find((device) => isRouterDevice(device)); if (r) { setSelectedDevice(r); setTerminalInput('show ip dhcp binding') } }}><code>show ip dhcp binding</code><span>Baux DHCP</span><ChevronRight size={13} /></button>
            </div>
          </section>

          <div className="right-bottom-card">
            <div className="achievement-icon"><Trophy size={17} /></div>
            <div><b>Prêt à certifier vos acquis ?</b><p>Progressez étape par étape vers le CCNA.</p></div>
            <ArrowRight size={15} />
          </div>
        </aside>
      </div>
      {notice && (
        <div className="toast-message" role="status">
          <span className="toast-icon"><Lightbulb size={15} /></span>
          <span>{notice}</span>
          <button aria-label="Fermer le message" onClick={() => setNotice('')}><X size={15} /></button>
        </div>
      )}
    </div>
  ) : (
    <GameExperience
      lab={activeLab}
      runtime={runtime}
      activeDevice={activeDevice}
      player={player}
      nearbyDevice={nearbyDevice}
      selectedPort={selectedPort}
      activeMission={activeMission}
      completedMissions={completedMissions}
      missionConditions={missionConditions}
      objectiveProgress={objectiveProgress}
      selectedQuizAnswer={selectedQuizAnswer}
      elapsedTime={elapsedTime}
      networkOnline={networkOnline}
      history={history}
      terminalInput={terminalInput}
      notice={notice}
      onMove={movePlayer}
      onInteract={interactWithNearby}
      onSetActiveDevice={setActiveDevice}
      onSelectLab={loadLab}
      onSetMission={selectMission}
      onSelectQuizAnswer={setSelectedQuizAnswer}
      onSetTerminalInput={handleTerminalChange}
      onTerminalKeyDown={handleTerminalKeyDown}
      onHostChange={updateHost}
      onRequestDhcp={requestDhcp}
      onUpdateServices={updateServices}
      onPortClick={handlePortClick}
      onDisconnectPort={disconnectPort}
      onCancelCable={() => {
        setSelectedPort(null)
        setNotice('Branchement du câble annulé.')
      }}
      onCommand={handleCommand}
      onVerify={verifyMission}
      onReset={resetLab}
      onResetProgress={resetProgress}
      onNotice={setNotice}
      onClassicMode={() => setLegacyMode(true)}
    />
  )
}

type GameExperienceProps = {
  lab: Lab
  runtime: Runtime
  activeDevice: DeviceId | null
  player: PlayerPosition
  nearbyDevice: DeviceId | null
  selectedPort: LinkEnd | null
  activeMission: number
  completedMissions: number[]
  missionConditions: boolean[]
  objectiveProgress: number
  selectedQuizAnswer: number | null
  elapsedTime: string
  networkOnline: boolean
  history: ConsoleEntry[]
  terminalInput: string
  notice: string
  onMove: (direction: PlayerPosition['facing']) => void
  onInteract: () => void
  onSetActiveDevice: (device: DeviceId | null) => void
  onSelectLab: (labId: string) => void
  onSetMission: (mission: number) => void
  onSelectQuizAnswer: (answer: number) => void
  onSetTerminalInput: (input: string) => void
  onTerminalKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void
  onHostChange: (field: 'ip' | 'mask' | 'gateway' | 'dns', value: string) => void
  onRequestDhcp: () => void
  onUpdateServices: (updater: (services: ServerServices) => ServerServices) => void
  onPortClick: (end: LinkEnd) => void
  onDisconnectPort: (device: DeviceId, port: string) => void
  onCancelCable: () => void
  onCommand: (event: FormEvent<HTMLFormElement>) => void
  onVerify: () => void
  onReset: () => void
  onResetProgress: () => void
  onNotice: (message: string) => void
  onClassicMode: () => void
}

function GameExperience({
  lab,
  runtime,
  activeDevice,
  player,
  nearbyDevice,
  selectedPort,
  activeMission,
  completedMissions,
  missionConditions,
  objectiveProgress,
  selectedQuizAnswer,
  elapsedTime,
  networkOnline,
  history,
  terminalInput,
  notice,
  onMove,
  onInteract,
  onSetActiveDevice,
  onSelectLab,
  onSetMission,
  onSelectQuizAnswer,
  onSetTerminalInput,
  onTerminalKeyDown,
  onHostChange,
  onRequestDhcp,
  onUpdateServices,
  onPortClick,
  onDisconnectPort,
  onCancelCable,
  onCommand,
  onVerify,
  onReset,
  onResetProgress,
  onNotice,
  onClassicMode,
}: GameExperienceProps) {
  const { configs, hosts, links } = runtime
  const gameTerminalRef = useRef<HTMLDivElement>(null)
  const gameMission = lab.missions[activeMission] ?? lab.missions[0]
  const activeEquipment = activeDevice ? DEVICES[activeDevice] : null
  // Les labos d'intégration affichent beaucoup d'équipements : on réduit leur
  // encombrement visuel pour garder une salle lisible.
  const crowdedRoom = lab.deviceIds.length > 8
  const hostLink = activeDevice
    ? links.find((link) =>
        [link.a, link.b].some((end) => end.device === activeDevice && end.port === 'Fa0'),
      ) ?? null
    : null
  const hostPeer = hostLink
    ? hostLink.a.device === activeDevice
      ? hostLink.b
      : hostLink.a
    : null
  useEffect(() => {
    if (gameTerminalRef.current) gameTerminalRef.current.scrollTop = gameTerminalRef.current.scrollHeight
  }, [runtime])

  return (
    <div className="game-screen">
      <header className="game-header">
        <div className="game-brand">
          <div className="game-brand-mark"><Network size={20} /></div>
          <div><strong>NET<span>LAB</span></strong><small>NETWORK ENGINEER SIMULATOR</small></div>
        </div>
        <div className="game-header-center">
          <span className="chapter-tag">CCNA 200-301</span>
          <ChevronRight size={14} />
          <span>{lab.domain}</span>
          <span className="live-tag"><i /> {lab.title.toUpperCase()}</span>
        </div>
        <div className="game-header-actions">
          <span className="game-clock"><Clock3 size={15} /> {elapsedTime}</span>
          <button className="game-header-button classic-view-button" onClick={onClassicMode}><Network size={13} /> Vue technique</button>
          <button className="game-header-button" onClick={onReset}><RotateCcw size={14} /> Recommencer</button>
          <button className="game-header-button" onClick={onResetProgress} title="Effacer les missions validées et le chrono"><Trash2 size={14} /> Progression</button>
          <button className="game-help-button" aria-label="Aide" onClick={() => onNotice('Maintenez WASD ou les flèches pour vous déplacer ; combinez deux touches pour aller en diagonale. Approchez-vous d’un appareil puis appuyez sur E pour agir.')}><CircleHelp size={17} /></button>
        </div>
      </header>

      <main className={`game-world${crowdedRoom ? ' game-world-crowded' : ''}`} aria-label="Salle de simulation réseau">
        <div className="room-back-wall">
          <div className="wall-window">
            <div className="window-pane" />
            <div className="window-glow" />
          </div>
          <div className="wall-pipe pipe-one" />
          <div className="wall-pipe pipe-two" />
          <div className="wall-light light-one" />
          <div className="wall-light light-two" />
          <div className="room-sign"><span>NETLAB TRAINING CENTER</span><b>{lab.domain.toUpperCase()} · {lab.title.toUpperCase()}</b></div>
          <div className="wall-shelf"><span /><span /><span /><span /></div>
          <div className="wall-outlet"><i /><i /><i /></div>
        </div>
        <div className="room-floor">
          <div className="floor-grid" />
          <div className="floor-light" />
        </div>
        <div className="floor-edge" />

        <svg className="world-wire-layer" viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true">
          {links.map((link) => {
            const startPosition = lab.positions[link.a.device]
            const endPosition = lab.positions[link.b.device]
            if (!startPosition || !endPosition) return null
            const start = { x: startPosition.x * 10, y: startPosition.y * 7 + 34 }
            const end = { x: endPosition.x * 10, y: endPosition.y * 7 + 34 }
            const middle = (start.x + end.x) / 2
            return (
              <g key={link.id}>
                <path d={`M ${start.x} ${start.y} C ${middle} ${start.y + 55}, ${middle} ${end.y + 55}, ${end.x} ${end.y}`} className="floor-cable-shadow" />
                <path d={`M ${start.x} ${start.y} C ${middle} ${start.y + 55}, ${middle} ${end.y + 55}, ${end.x} ${end.y}`} className="floor-cable" />
                <circle cx={start.x} cy={start.y} r="4" className="floor-cable-terminal" />
                <circle cx={end.x} cy={end.y} r="4" className="floor-cable-terminal" />
              </g>
            )
          })}
        </svg>

        <div className="rack-shadow rack-shadow-one" />
        <div className="rack-shadow rack-shadow-two" />
        {lab.deviceIds.map((device) => {
          const position = lab.positions[device]
          const occupiedPorts = links.flatMap((link) =>
            [link.a, link.b].filter((end) => end.device === device).map((end) => end.port),
          )
          return (
            <div
              className={`world-device world-device-${DEVICES[device].kind} ${nearbyDevice === device ? 'world-device-nearby' : ''}`}
              key={device}
              style={{ left: `${position.x}%`, top: `${position.y}%`, zIndex: Math.round(position.y) }}
            >
              <div className="device-shadow" />
              <div className="device-plinth"><i /><i /><i /></div>
              <EquipmentIllustration device={device} />
              <div className="world-device-label">
                <span className={`world-device-led ${deviceConfigured(device, configs[device], hosts[device]) ? 'led-ready' : ''}`} />
                <strong>{configs[device].hostname}</strong>
                <small>{DEVICES[device].model}</small>
              </div>
              <div className="world-port-lights">
                {DEVICES[device].ports.slice(0, 8).map((port) => (
                  <i className={occupiedPorts.includes(port) ? 'port-light-connected' : ''} key={port} title={port} />
                ))}
              </div>
            </div>
          )
        })}

        <div className={`technician ${player.facing}`} style={{ left: `${player.x}%`, top: `${player.y}%`, zIndex: Math.round(player.y) + 10 }}>
          <div className="technician-nameplate">TECHNICIEN</div>
          <TechnicianSprite carryingCable={Boolean(selectedPort)} />
          {selectedPort && <div className="cable-spool"><Cable size={13} /> CÂBLE EN MAIN</div>}
        </div>

        {nearbyDevice && !activeDevice && (
          <button className="proximity-action" style={{ left: `${lab.positions[nearbyDevice].x}%`, top: `${lab.positions[nearbyDevice].y - 10}%` }} onClick={onInteract}>
            <kbd>E</kbd>
            <span>INTERAGIR AVEC <b>{DEVICES[nearbyDevice].label}</b></span>
          </button>
        )}

        <div className="room-location-label"><Map size={13} /> {lab.title.toUpperCase()} <span>·</span> {lab.difficulty}</div>
        <div className="floor-ambient ambient-a" />
        <div className="floor-ambient ambient-b" />
      </main>

      <div className="game-overlay">
        <section className="mission-hud game-glass">
          <div className="mission-chapter-row">
            <label htmlFor="game-lab-select">LABORATOIRE CCNA</label>
            <select
              id="game-lab-select"
              className="chapter-select"
              value={lab.id}
              onChange={(event) => { onSelectLab(event.target.value); event.currentTarget.blur() }}
            >
              {LABS.map((item) => (
                <option key={item.id} value={item.id}>{item.domain} · {item.title}</option>
              ))}
            </select>
          </div>
          <div className="mission-hud-top">
            <div className="mission-icon"><GraduationCap size={17} /></div>
            <div><span>MISSION {activeMission + 1} / {lab.missions.length} <i /> CCNA</span><strong>{gameMission.title}</strong></div>
            <span className="mission-difficulty">{gameMission.kind === 'quiz' ? 'QUIZ' : 'LAB'}</span>
          </div>
          <p>{gameMission.description}</p>
          <div className="mission-progress-caption"><span>OBJECTIF DE MISSION</span><b>{objectiveProgress}/1</b></div>
          <div className="mission-progress-track"><i style={{ width: objectiveProgress ? '100%' : '0%' }} /></div>
          <div className={`mission-objective ${objectiveProgress ? 'objective-complete' : ''}`}>
            <span>{objectiveProgress ? <Check size={12} /> : <i />}</span>
            {gameMission.objective}
          </div>
          {gameMission.kind === 'quiz' && (
            <div className="mission-quiz-options game-quiz-options" role="group" aria-label={gameMission.question}>
              <strong>{gameMission.question}</strong>
              {gameMission.answers?.map((answer, index) => (
                <button
                  key={answer.label}
                  className={selectedQuizAnswer === index ? 'selected' : ''}
                  aria-pressed={selectedQuizAnswer === index}
                  onClick={() => onSelectQuizAnswer(index)}
                >
                  {answer.label}
                </button>
              ))}
            </div>
          )}
          <div className="mission-hud-actions">
            <button className={`mission-verify ${missionConditions[activeMission] ? 'mission-ready' : ''}`} onClick={onVerify}>
              {completedMissions.includes(activeMission) ? <CheckCircle2 size={14} /> : <ShieldCheck size={14} />}
              {completedMissions.includes(activeMission) ? 'MISSION VALIDÉE' : 'VÉRIFIER'}
            </button>
            <button className="mission-hint" aria-label="Afficher un indice" onClick={() => onNotice(gameMission.hint)}><Lightbulb size={14} /></button>
          </div>
          <div className="mission-selectors">
            {lab.missions.map((mission, index) => (
              <button
                key={mission.title}
                className={`${index === activeMission ? 'active' : ''} ${completedMissions.includes(index) ? 'done' : ''}`}
                onClick={() => onSetMission(index)}
                aria-label={`Mission ${index + 1} ${mission.title}`}
              >
                {completedMissions.includes(index) ? <Check size={11} /> : `0${index + 1}`}
              </button>
            ))}
            <span>{completedMissions.length}/{lab.missions.length} MISSIONS</span>
          </div>
        </section>

        <section className="network-hud game-glass">
          <div className="network-hud-title"><span><Activity size={14} /> ÉTAT DU RÉSEAU</span><i className={networkOnline ? 'network-ready' : ''} /></div>
          <strong className={networkOnline ? 'network-ready-text' : ''}>{networkOnline ? 'CONNECTÉ' : 'EN ATTENTE'}</strong>
          <div className="network-hud-meta">
            <span><HardDrive size={12} /> {lab.deviceIds.length} équipements</span>
            <span><Cable size={12} /> {links.length} {links.length === 1 ? 'câble' : 'câbles'}</span>
          </div>
          <div className="network-mini-map">
            {lab.deviceIds.slice(0, 4).flatMap((device, index) => {
              const connected = deviceConfigured(device, configs[device], hosts[device])
              const previous = index > 0 ? lab.deviceIds[index - 1] : null
              const line = previous ? (
                <i
                  key={`line-${device}`}
                  className={connected && deviceConfigured(previous, configs[previous], hosts[previous]) ? 'line-on' : ''}
                />
              ) : null
              const icon = (
                <span key={`map-${device}`} className={connected ? 'connected' : ''} title={configs[device].hostname}>
                  {DEVICES[device].kind === 'router' ? <Router size={13} /> : DEVICES[device].kind === 'switch' ? <Server size={13} /> : <Monitor size={13} />}
                </span>
              )
              return line ? [line, icon] : [icon]
            })}
          </div>
        </section>

        {selectedPort && (
          <div className="cable-task game-glass">
            <div className="cable-task-icon"><Cable size={16} /></div>
            <div><span>CÂBLE EN COURS</span><strong>{DEVICES[selectedPort.device].label} · {selectedPort.port}</strong><small>Rejoignez un autre appareil et choisissez un port libre.</small></div>
            <button onClick={onCancelCable} aria-label="Annuler la sélection du câble"><X size={14} /></button>
          </div>
        )}

        <section className="movement-hud game-glass">
          <div className="movement-label"><Gamepad2 size={14} /><span>DÉPLACEMENT</span><b>WASD</b></div>
          <div className="dpad">
            <span />
            <button aria-label="Avancer" onClick={() => onMove('up')}><ArrowUp size={15} /></button>
            <span />
            <button aria-label="Aller à gauche" onClick={() => onMove('left')}><ArrowLeft size={15} /></button>
            <button className="dpad-center" aria-label="Interagir" onClick={onInteract}><span>E</span></button>
            <button aria-label="Aller à droite" onClick={() => onMove('right')}><ArrowRight size={15} /></button>
            <span />
            <button aria-label="Reculer" onClick={() => onMove('down')}><ArrowDown size={15} /></button>
            <span />
          </div>
          <div className="movement-help"><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd><span>POUR BOUGER</span></div>
        </section>

        <div className="interaction-hint-bar">
          <span className="hint-key">E</span>
          <span>
            {selectedPort
              ? `CÂBLE EN MAIN · ${DEVICES[selectedPort.device].label} ${selectedPort.port}`
              : nearbyDevice
                ? `INTERAGIR · ${DEVICES[nearbyDevice].label}`
                : 'OUVRIR UN ÉQUIPEMENT POUR CÂBLER'}
          </span>
          <i />
          <span>{selectedPort ? 'CLIQUEZ UN PORT LIBRE SUR UN AUTRE ÉQUIPEMENT' : 'ÉCHAP POUR FERMER'}</span>
        </div>
      </div>

      {notice && (
        <div className="game-toast" role="status">
          <Lightbulb size={15} />
          <span>{notice}</span>
          <button aria-label="Fermer le message" onClick={() => onNotice('')}><X size={14} /></button>
        </div>
      )}

      {activeDevice && activeEquipment && (
        <div className="device-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onSetActiveDevice(null) }}>
          <section className={`device-modal device-modal-${DEVICES[activeDevice].kind}`} aria-label={`Interaction avec ${activeEquipment.label}`}>
            <header className="device-modal-header">
              <div className="modal-device-light"><i /></div>
              <div>
                <span>
                  {DEVICES[activeDevice].kind === 'router'
                    ? 'CONSOLE ROUTEUR'
                    : DEVICES[activeDevice].kind === 'switch'
                      ? 'CONSOLE COMMUTATEUR'
                      : DEVICES[activeDevice].kind === 'server'
                        ? 'SERVEUR'
                        : 'POSTE DE TRAVAIL'}
                </span>
                <strong>{configs[activeDevice].hostname} <small>· {activeEquipment.model}</small></strong>
              </div>
              <div className="modal-live"><i /> ACTIF</div>
              <button aria-label="Fermer" onClick={() => onSetActiveDevice(null)}><X size={17} /></button>
            </header>

            {isHostDevice(activeDevice) ? (
              <div className="pc-workstation">
                <div className="pc-modal-art">
                  <EquipmentIllustration device={activeDevice} />
                  <div className="pc-modal-tag"><Monitor size={13} /> {DEVICES[activeDevice].kind === 'server' ? 'SERVEUR LOCAL' : 'CONSOLE LOCALE'} · {configs[activeDevice].hostname}</div>
                </div>
                <div className="pc-settings-card">
                  <div className="settings-title">
                    <div><span>PARAMÈTRES RÉSEAU</span><strong>Configuration IPv4</strong></div>
                    <span className="ipv4-chip">TCP / IPv4</span>
                  </div>
                  <HostSettings
                    device={activeDevice}
                    host={hosts[activeDevice]}
                    onHostChange={onHostChange}
                    onRequestDhcp={onRequestDhcp}
                    onUpdateServices={onUpdateServices}
                  />
                  <div className="pc-ethernet-row">
                    <div><Cable size={13} /><span>Ethernet · Fa0</span><i className={hostLink ? 'ethernet-linked' : ''} /></div>
                    {hostLink && hostPeer ? (
                      <>
                        <span className="pc-ethernet-peer">{DEVICES[hostPeer.device].label} · {hostPeer.port}</span>
                        <button className="pc-unplug-button" onClick={() => onDisconnectPort(activeDevice, 'Fa0')}>Débrancher</button>
                      </>
                    ) : (
                      <button
                        className="pc-connect-button"
                        onClick={() => {
                          onPortClick({ device: activeDevice, port: 'Fa0' })
                          onSetActiveDevice(null)
                        }}
                      >
                        {selectedPort && selectedPort.device !== activeDevice ? 'Connecter ce câble' : 'Brancher un câble'}
                      </button>
                    )}
                  </div>
                  <div className="pc-ethernet-help">
                    <Lightbulb size={12} /> Cliquez sur « Brancher un câble », puis approchez-vous du switch et cliquez sur un port libre (E).
                  </div>
                  <button className="apply-network-button" onClick={() => { onNotice('Paramètres réseau appliqués.'); onSetActiveDevice(null) }}><Check size={15} /> Appliquer la configuration</button>
                  <div className="pc-console">
                    <div className="ios-banner">Console locale · {configs[activeDevice].hostname}</div>
                    {history.map((entry, index) => (
                      <div className="ios-entry" key={`${index}-${entry.command}`}>
                        <div><b>{entry.prompt}</b> {entry.command}</div>
                        {entry.output && <pre>{entry.output}</pre>}
                      </div>
                    ))}
                    <form className="ios-command-form" onSubmit={onCommand}>
                      <span>{`${configs[activeDevice].hostname}>`}</span>
                      <input
                        autoComplete="off"
                        aria-label="Commande locale"
                        placeholder="ipconfig, ping, curl…"
                        spellCheck={false}
                        value={terminalInput}
                        onChange={(event) => onSetTerminalInput(event.target.value)}
                        onKeyDown={onTerminalKeyDown}
                      />
                      <button disabled={!terminalInput.trim()} aria-label="Exécuter la commande"><Send size={14} /></button>
                    </form>
                  </div>
                </div>
                <div className="modal-footer-hint"><span className="key-pill">E</span> Paramétrez l’appareil, puis testez la connectivité depuis la console.</div>
              </div>
            ) : (
              <>
                <div className="device-modal-overview">
                  <div className="device-modal-art"><EquipmentIllustration device={activeDevice} /></div>
                  <div className="equipment-identity">
                    <span>ÉQUIPEMENT CISCO · IOS 15.2</span>
                    <strong>{configs[activeDevice].hostname}</strong>
                    <small>{activeEquipment.model} · {DEVICES[activeDevice].ports.length} interfaces</small>
                    <div className="modal-port-state"><i /> {links.filter((link) => link.a.device === activeDevice || link.b.device === activeDevice).length} lien(s) physique(s)</div>
                  </div>
                </div>
                <div className="device-modal-body">
                  <div className="port-workbench">
                    <div className="workbench-heading"><span><Cable size={14} /> PANNEAU DE BRASSAGE</span><small>{selectedPort ? '1 CÂBLE EN MAIN' : 'SÉLECTIONNEZ UN PORT'}</small></div>
                    {selectedPort && <div className="port-task-note"><Cable size={13} /> Câble relié à <b>{DEVICES[selectedPort.device].label} · {selectedPort.port}</b>. Choisissez un port libre sur un autre appareil.</div>}
                    <div className="physical-ports">
                      {activeEquipment.ports.map((port) => {
                        const end = { device: activeDevice, port }
                        const matchingLink = links.find((link) =>
                          [link.a, link.b].some((item) => item.device === activeDevice && item.port === port),
                        )
                        const blockedBySource = selectedPort?.device === activeDevice
                        return (
                          <div className={`physical-port-row ${matchingLink ? 'occupied' : ''}`} key={port}>
                            <button
                              className="physical-port-button"
                              disabled={Boolean(matchingLink) || blockedBySource}
                              onClick={() => onPortClick(end)}
                            >
                              <span className="physical-port-socket"><i /></span>
                              <strong>{port}</strong>
                              <small>{matchingLink ? 'CÂBLE CONNECTÉ' : 'PORT LIBRE'}</small>
                              <span className={`physical-port-led ${matchingLink ? 'connected' : ''}`} />
                            </button>
                            {matchingLink && <button className="unplug-button" onClick={() => onDisconnectPort(activeDevice, port)} title={`Débrancher ${port}`}><X size={13} /></button>}
                          </div>
                        )
                      })}
                    </div>
                    <div className="workbench-hint"><Lightbulb size={13} /> Cliquez sur un port libre, déplacez-vous jusqu’à l’autre appareil, puis branchez l’autre extrémité.</div>
                  </div>

                  <div className="ios-workbench">
                    <div className="ios-titlebar"><div><Terminal size={14} /><span>TERMINAL IOS</span></div><span className="ios-online"><i /> CONSOLE ACTIVE</span></div>
                    <div className="ios-log" ref={gameTerminalRef}>
                      <div className="ios-banner">NETLAB IOS v15.2 · Accès console local</div>
                      {history.map((entry, index) => (
                        <div className="ios-entry" key={`${index}-${entry.command}`}>
                          <div><b>{entry.prompt}</b> {entry.command}</div>
                          {entry.output && <pre>{entry.output}</pre>}
                        </div>
                      ))}
                      <div className="ios-current-line"><b>{getPrompt(configs[activeDevice])}</b> <span className="cursor-block" /></div>
                      <form className="ios-command-form" onSubmit={onCommand}>
                        <span>{getPrompt(configs[activeDevice])}</span>
                        <input
                          autoComplete="off"
                          aria-label="Commande IOS"
                          placeholder="Saisir une commande IOS…"
                          spellCheck={false}
                          value={terminalInput}
                          onChange={(event) => onSetTerminalInput(event.target.value)}
                          onKeyDown={onTerminalKeyDown}
                        />
                        <button disabled={!terminalInput.trim()} aria-label="Exécuter la commande"><Send size={14} /></button>
                      </form>
                    </div>
                    <div className="ios-statusbar"><span>MODE <b>{modeLabel(configs[activeDevice].mode).toUpperCase()}</b></span><span>ENTRÉE exécute · Tab complète · ↑ historique</span></div>
                  </div>
                </div>
                <footer className="device-modal-footer"><span><span className="key-pill">E</span> Fermer l’équipement</span><span>Matériel de formation · Simulation locale</span></footer>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

function DeviceCard({
  id,
  title,
  model,
  ports,
  selectedPort,
  links,
  onPortClick,
  onSelect,
  isSelected,
  isConfigured,
}: {
  id: DeviceId
  title: string
  model: string
  ports: string[]
  selectedPort: LinkEnd | null
  links: Link[]
  onPortClick: (end: LinkEnd) => void
  onSelect: () => void
  isSelected: boolean
  isConfigured: boolean
}) {
  const kind = DEVICES[id].kind
  const icon =
    kind === 'router' ? <Router size={22} /> : kind === 'switch' ? <Server size={22} /> : kind === 'server' ? <HardDrive size={22} /> : <Cpu size={22} />
  const typeLabel = kind === 'router' ? 'ROUTEUR' : kind === 'switch' ? 'COMMUTATEUR' : kind === 'server' ? 'SERVEUR' : 'CLIENT'
  const deviceClass = kind === 'switch' ? 'switch' : kind
  return (
    <div className={`device-card ${isSelected ? 'device-selected' : ''}`} onClick={onSelect}>
      <div className="device-card-heading">
        <div className={`device-icon ${deviceClass}-device-icon`}>{icon}</div>
        <div className="device-title-block"><span>{typeLabel}</span><strong>{title}</strong></div>
        <span className={`device-status ${isConfigured ? 'configured' : ''}`}><i /></span>
      </div>
      <div className="device-model">{model}</div>
      <div className="device-port-list">
        {ports.map((port) => {
          const end = { device: id, port }
          const isOccupied = links.some((link) =>
            [link.a, link.b].some((item) => item.device === id && item.port === port),
          )
          const isChosen = selectedPort?.device === id && selectedPort.port === port
          return (
            <button
              key={port}
              type="button"
              data-port={`${id}-${port}`}
              className={`port-button ${isOccupied ? 'port-connected' : ''} ${isChosen ? 'port-selected' : ''}`}
              title={`${title} · ${port}${isOccupied ? ' · connecté' : ''}`}
              onClick={(event) => { event.stopPropagation(); onPortClick(end) }}
            >
              <span className="port-dot" />{port}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default App
