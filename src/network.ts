// Socle du simulateur : modèles de données, catalogue d'équipements et
// moteur de connectivité (couches 2 et 3) partagé par les labos.

export type DeviceKind = 'router' | 'switch' | 'pc' | 'server'
export type DeviceId = string
export type Mode =
  | 'user'
  | 'privileged'
  | 'config'
  | 'interface'
  | 'vlan'
  | 'dhcp'
  | 'ospf'
  | 'line'

export type PortSecurityConfig = {
  enabled: boolean
  maximum: number
  macs: string[]
  violation: 'protect' | 'restrict' | 'shutdown'
}

export type InterfaceConfig = {
  adminUp: boolean
  ip: string
  mask: string
  accessVlan: string
  switchportMode: string
  allowedVlans: string
  nativeVlan: string
  description: string
  dot1q: string
  parent: string
  aclIn: string
  aclOut: string
  helperAddress: string
  portSecurity: PortSecurityConfig
}

export type StaticRoute = { network: string; mask: string; nextHop: string }
export type DhcpPool = {
  name: string
  network: string
  mask: string
  defaultRouter: string
  dnsServer: string
  lease: string
}
export type AclRule = {
  id: string
  action: 'permit' | 'deny'
  protocol: string
  source: string
  sourceWildcard: string
  destination: string
  destinationWildcard: string
}
export type OspfConfig = {
  processId: string
  routerId: string
  networks: { network: string; wildcard: string; area: string }[]
}
export type NatConfig = {
  inside: string[]
  outside: string[]
  overloadAcl: string | null
  staticRules: { insideLocal: string; insideGlobal: string }[]
}

export type DeviceConfig = {
  hostname: string
  mode: Mode
  currentInterface: string | null
  currentVlan: string | null
  currentPool: string | null
  currentOspf: string | null
  vlans: string[]
  vlanNames: Record<string, string>
  interfaces: Record<string, InterfaceConfig>
  routes: StaticRoute[]
  defaultGateway: string
  dhcpPools: DhcpPool[]
  dhcpExcluded: string[]
  acls: AclRule[]
  ospf: OspfConfig | null
  nat: NatConfig
  username: string
  enableSecret: string
  domainName: string
  vtySsh: boolean
  savedConfig: string | null
}

export type DhcpServicePool = {
  network: string
  mask: string
  start: string
  end: string
  gateway: string
  dns: string
}
export type DnsRecord = { name: string; ip: string }
export type ServerServices = {
  dhcp: { enabled: boolean; pool: DhcpServicePool }
  dns: { enabled: boolean; records: DnsRecord[] }
  http: { enabled: boolean; page: string }
}

export type HostConfig = {
  ip: string
  mask: string
  gateway: string
  dns: string
  dhcp: boolean
  services: ServerServices | null
}

export type LinkEnd = { device: DeviceId; port: string }
export type Link = { id: string; a: LinkEnd; b: LinkEnd }

export type DeviceSpec = {
  label: string
  kind: DeviceKind
  model: string
  platform: string
  ports: string[]
}

export type Runtime = {
  configs: Record<DeviceId, DeviceConfig>
  hosts: Record<DeviceId, HostConfig>
  links: Link[]
  flags: Record<string, boolean>
}

// ---------------------------------------------------------------------------
// Catalogue : identifiants uniques réutilisés par les différents labos.
// ---------------------------------------------------------------------------
const SWITCH_PORTS = ['Gi0/1', 'Gi0/2', 'Gi0/3', 'Fa0/1', 'Fa0/2', 'Fa0/3', 'Fa0/4']

export const DEVICES: Record<DeviceId, DeviceSpec> = {
  r1: { label: 'R1', kind: 'router', model: 'Cisco ISR 4321', platform: 'ISR4321', ports: ['G0/0', 'G0/1', 'G0/2'] },
  r2: { label: 'R2', kind: 'router', model: 'Cisco ISR 4321', platform: 'ISR4321', ports: ['G0/0', 'G0/1', 'G0/2'] },
  r3: { label: 'R3', kind: 'router', model: 'Cisco ISR 4321', platform: 'ISR4321', ports: ['G0/0', 'G0/1', 'G0/2'] },
  sw1: { label: 'SW-01', kind: 'switch', model: 'Catalyst 2960', platform: 'WS-C2960', ports: SWITCH_PORTS },
  sw2: { label: 'SW-02', kind: 'switch', model: 'Catalyst 2960', platform: 'WS-C2960', ports: SWITCH_PORTS },
  sw3: { label: 'SW-03', kind: 'switch', model: 'Catalyst 2960', platform: 'WS-C2960', ports: SWITCH_PORTS },
  pc1: { label: 'PC-01', kind: 'pc', model: 'Poste client', platform: 'PC', ports: ['Fa0'] },
  pc2: { label: 'PC-02', kind: 'pc', model: 'Poste client', platform: 'PC', ports: ['Fa0'] },
  pc3: { label: 'PC-03', kind: 'pc', model: 'Poste client', platform: 'PC', ports: ['Fa0'] },
  pc4: { label: 'PC-04', kind: 'pc', model: 'Poste client', platform: 'PC', ports: ['Fa0'] },
  srv1: { label: 'SRV-01', kind: 'server', model: 'Serveur Linux', platform: 'SRV', ports: ['Fa0'] },
  srv2: { label: 'SRV-02', kind: 'server', model: 'Serveur Linux', platform: 'SRV', ports: ['Fa0'] },
  web1: { label: 'WEB-PUB', kind: 'server', model: 'Serveur public', platform: 'SRV', ports: ['Fa0'] },
}

export function isSwitchDevice(device: DeviceId) {
  return DEVICES[device]?.kind === 'switch'
}

export function isRouterDevice(device: DeviceId) {
  return DEVICES[device]?.kind === 'router'
}

export function isHostDevice(device: DeviceId) {
  const kind = DEVICES[device]?.kind
  return kind === 'pc' || kind === 'server'
}

export const emptyInterface = (): InterfaceConfig => ({
  adminUp: false,
  ip: '',
  mask: '',
  accessVlan: '1',
  switchportMode: 'dynamic auto',
  allowedVlans: 'all',
  nativeVlan: '1',
  description: '',
  dot1q: '',
  parent: '',
  aclIn: '',
  aclOut: '',
  helperAddress: '',
  portSecurity: { enabled: false, maximum: 1, macs: [], violation: 'shutdown' },
})

export function createDeviceConfig(device: DeviceId, hostname = DEVICES[device].label): DeviceConfig {
  const spec = DEVICES[device]
  return {
    hostname,
    mode: 'user',
    currentInterface: null,
    currentVlan: null,
    currentPool: null,
    currentOspf: null,
    vlans: ['1'],
    vlanNames: { '1': 'default' },
    interfaces: Object.fromEntries(spec.ports.map((port) => [port, emptyInterface()])),
    routes: [],
    defaultGateway: '',
    dhcpPools: [],
    dhcpExcluded: [],
    acls: [],
    ospf: null,
    nat: { inside: [], outside: [], overloadAcl: null, staticRules: [] },
    username: '',
    enableSecret: '',
    domainName: '',
    vtySsh: false,
    savedConfig: null,
  }
}

export function createHostConfig(): HostConfig {
  return {
    ip: '',
    mask: '255.255.255.0',
    gateway: '',
    dns: '',
    dhcp: false,
    services: null,
  }
}

export function createServerServices(): ServerServices {
  return {
    dhcp: {
      enabled: false,
      pool: { network: '', mask: '255.255.255.0', start: '', end: '', gateway: '', dns: '' },
    },
    dns: { enabled: false, records: [] },
    http: { enabled: false, page: 'Bienvenue sur le serveur web du labo.' },
  }
}

// ---------------------------------------------------------------------------
// Utilitaires adresses et interfaces
// ---------------------------------------------------------------------------
export function isValidIpv4(value: string) {
  const parts = value.split('.')
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  )
}

export function ipToNumber(ip: string) {
  return ip
    .split('.')
    .reduce((acc, part) => ((acc << 8) + Number(part)) >>> 0, 0)
}

export function numberToIp(value: number) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.')
}

export function maskToPrefix(mask: string) {
  if (!isValidIpv4(mask)) return null
  const bits = mask
    .split('.')
    .map((part) => Number(part).toString(2).padStart(8, '0'))
    .join('')
  if (!/^1*0*$/.test(bits)) return null
  return [...bits].filter((bit) => bit === '1').length
}

export function networkAddress(ip: string, mask: string) {
  return numberToIp((ipToNumber(ip) & ipToNumber(mask)) >>> 0)
}

export function sameSubnet(a: string, mask: string, b: string) {
  return isValidIpv4(a) && isValidIpv4(mask) && isValidIpv4(b) && networkAddress(a, mask) === networkAddress(b, mask)
}

export function ipInSubnet(ip: string, network: string, mask: string) {
  return isValidIpv4(ip) && isValidIpv4(network) && isValidIpv4(mask) && networkAddress(ip, mask) === network
}

export function fullPortName(port: string) {
  if (/^Gi/i.test(port)) return `GigabitEthernet${port.slice(2)}`
  if (/^G/i.test(port)) return `GigabitEthernet${port.slice(1)}`
  if (/^Fa/i.test(port)) return `FastEthernet${port.slice(2)}`
  return port
}

export function shortPortName(port: string) {
  if (/^Gi/i.test(port)) return `Gig ${port.slice(2)}`
  if (/^G/i.test(port)) return `Gig ${port.slice(1)}`
  return `Fa ${port.slice(2)}`
}

export function normalizeInterface(input: string, device: DeviceId) {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/^gigabitethernet/, 'gi')
    .replace(/^gig/, 'gi')
    .replace(/^fastethernet/, 'fa')
    .replace(/^fast/, 'fa')
    .replace(/\s/g, '')
  const [base, sub] = cleaned.split('.')
  const port = DEVICES[device].ports.find((candidate) => candidate.toLowerCase() === base)
  if (!port) return null
  if (!sub) return port
  if (!/^\d+$/.test(sub)) return null
  return `${port}.${sub}`
}

export function getPrompt(config: DeviceConfig) {
  const suffix =
    config.mode === 'user'
      ? '>'
      : config.mode === 'interface'
        ? '(config-if)#'
        : config.mode === 'vlan'
          ? '(config-vlan)#'
          : config.mode === 'dhcp'
            ? '(dhcp-config)#'
            : config.mode === 'ospf'
              ? '(config-router)#'
              : config.mode === 'line'
                ? '(config-line)#'
                : config.mode === 'config'
                  ? '(config)#'
                  : '#'
  return `${config.hostname}${suffix}`
}

export function cloneConfig(config: DeviceConfig): DeviceConfig {
  return {
    ...config,
    vlans: [...config.vlans],
    vlanNames: { ...config.vlanNames },
    interfaces: Object.fromEntries(
      Object.entries(config.interfaces).map(([port, iface]) => [
        port,
        { ...iface, portSecurity: { ...iface.portSecurity, macs: [...iface.portSecurity.macs] } },
      ]),
    ),
    routes: config.routes.map((route) => ({ ...route })),
    dhcpPools: config.dhcpPools.map((pool) => ({ ...pool })),
    dhcpExcluded: [...config.dhcpExcluded],
    acls: config.acls.map((rule) => ({ ...rule })),
    ospf: config.ospf
      ? { ...config.ospf, networks: config.ospf.networks.map((network) => ({ ...network })) }
      : null,
    nat: {
      ...config.nat,
      inside: [...config.nat.inside],
      outside: [...config.nat.outside],
      staticRules: config.nat.staticRules.map((rule) => ({ ...rule })),
    },
  }
}

// ---------------------------------------------------------------------------
// Modèle de couche 2 : segments de broadcast par VLAN
// ---------------------------------------------------------------------------
type SegmentModel = {
  byPortVlan: Map<string, string>
}

function switchPortCarriesVlan(iface: InterfaceConfig, vlan: string) {
  if (!iface.adminUp) return false
  if (iface.switchportMode === 'trunk') {
    return iface.allowedVlans === 'all' || iface.allowedVlans.split(',').includes(vlan)
  }
  return iface.accessVlan === vlan
}

function switchPortVlan(iface: InterfaceConfig) {
  return iface.switchportMode === 'trunk' ? iface.nativeVlan : iface.accessVlan
}

function linkedPort(runtime: Runtime, device: DeviceId, port: string) {
  const link = runtime.links.find(
    (item) =>
      (item.a.device === device && item.a.port === port) ||
      (item.b.device === device && item.b.port === port),
  )
  if (!link) return null
  return link.a.device === device ? link.b : link.a
}

function buildSegments(runtime: Runtime): SegmentModel {
  const vlans = new Set<string>(['1'])
  for (const [device, config] of Object.entries(runtime.configs)) {
    if (!isSwitchDevice(device)) continue
    config.vlans.forEach((vlan) => vlans.add(vlan))
    Object.values(config.interfaces).forEach((iface) => {
      if (iface.accessVlan) vlans.add(iface.accessVlan)
      if (iface.nativeVlan) vlans.add(iface.nativeVlan)
      if (iface.dot1q) vlans.add(iface.dot1q)
    })
  }
  const byPortVlan = new Map<string, string>()
  for (const vlan of vlans) {
    const parent = new Map<string, string>()
    const find = (node: string): string => {
      const current = parent.get(node) ?? node
      if (current === node) return node
      const root = find(current)
      parent.set(node, root)
      return root
    }
    const union = (a: string, b: string) => {
      const rootA = find(a)
      const rootB = find(b)
      if (rootA !== rootB) parent.set(rootB, rootA)
    }
    const carrying = new Set<string>()
    for (const [device, config] of Object.entries(runtime.configs)) {
      if (!isSwitchDevice(device)) continue
      for (const port of DEVICES[device].ports) {
        if (switchPortCarriesVlan(config.interfaces[port], vlan)) {
          carrying.add(`${device}:${port}`)
        }
      }
    }
    for (const link of runtime.links) {
      const a = `${link.a.device}:${link.a.port}`
      const b = `${link.b.device}:${link.b.port}`
      if (carrying.has(a) && carrying.has(b)) union(a, b)
    }
    // Un commutateur relaie le trafic entre tous ses ports du même VLAN.
    for (const device of Object.keys(runtime.configs)) {
      if (!isSwitchDevice(device)) continue
      const ports = DEVICES[device].ports.filter((port) => carrying.has(`${device}:${port}`))
      for (let index = 1; index < ports.length; index += 1) {
        union(`${device}:${ports[0]}`, `${device}:${ports[index]}`)
      }
    }
    for (const node of carrying) {
      byPortVlan.set(`${node}|${vlan}`, `vlan:${vlan}:${find(node)}`)
    }
  }
  return { byPortVlan }
}

function segmentForRouterInterface(
  runtime: Runtime,
  segments: SegmentModel,
  device: DeviceId,
  port: string,
  iface: InterfaceConfig,
) {
  const physical = iface.parent || port
  const other = linkedPort(runtime, device, physical)
  if (!other) return null
  if (!isSwitchDevice(other.device)) {
    return `direct:${[device, physical, other.device, other.port].sort().join('|')}`
  }
  const otherIface = runtime.configs[other.device].interfaces[other.port]
  const vlan = iface.dot1q || switchPortVlan(otherIface)
  return segments.byPortVlan.get(`${other.device}:${other.port}|${vlan}`) ?? null
}

function segmentForHost(runtime: Runtime, segments: SegmentModel, device: DeviceId) {
  const other = linkedPort(runtime, device, 'Fa0')
  if (!other) return null
  if (!isSwitchDevice(other.device)) {
    return `direct:${[device, 'Fa0', other.device, other.port].sort().join('|')}`
  }
  const otherIface = runtime.configs[other.device].interfaces[other.port]
  return segments.byPortVlan.get(`${other.device}:${other.port}|${switchPortVlan(otherIface)}`) ?? null
}

type Attachment = {
  device: DeviceId
  ip: string
  mask: string
  segment: string | null
  port: string
}

type RouteEntry = {
  network: string
  mask: string
  nextHop: string | null
  kind: 'connected' | 'static' | 'ospf'
  port?: string
}

function attachments(runtime: Runtime, segments: SegmentModel): Attachment[] {
  const list: Attachment[] = []
  for (const [device, config] of Object.entries(runtime.configs)) {
    if (!isRouterDevice(device)) continue
    for (const [port, iface] of Object.entries(config.interfaces)) {
      if (!iface.ip || !iface.adminUp) continue
      list.push({
        device,
        ip: iface.ip,
        mask: iface.mask,
        segment: segmentForRouterInterface(runtime, segments, device, port, iface),
        port,
      })
    }
  }
  for (const [device, host] of Object.entries(runtime.hosts)) {
    if (!host.ip) continue
    list.push({
      device,
      ip: host.ip,
      mask: host.mask,
      segment: segmentForHost(runtime, segments, device),
      port: 'Fa0',
    })
  }
  return list
}

function connectedRoutes(config: DeviceConfig): RouteEntry[] {
  return Object.entries(config.interfaces)
    .filter(([, iface]) => iface.ip && iface.mask && iface.adminUp)
    .map(([port, iface]) => ({
      network: networkAddress(iface.ip, iface.mask),
      mask: iface.mask,
      nextHop: null,
      kind: 'connected' as const,
      port,
    }))
}

function routePrefix(mask: string) {
  return maskToPrefix(mask) ?? 0
}

function lookupRoute(routes: RouteEntry[], target: string) {
  return (
    routes
      .filter((route) => ipInSubnet(target, route.network, route.mask))
      .sort((a, b) => routePrefix(b.mask) - routePrefix(a.mask))[0] ?? null
  )
}

function ospfNeighbors(runtime: Runtime, attachmentsList: Attachment[]) {
  const routers = Object.entries(runtime.configs)
    .filter(([device, config]) => isRouterDevice(device) && config.ospf)
    .map(([device]) => device)
  const neighbors = new Map<DeviceId, Set<DeviceId>>()
  for (const device of routers) neighbors.set(device, new Set())
  for (const a of attachmentsList) {
    for (const b of attachmentsList) {
      if (a.device >= b.device) continue
      if (!routers.includes(a.device) || !routers.includes(b.device)) continue
      if (!a.segment || a.segment !== b.segment) continue
      const configA = runtime.configs[a.device]
      const configB = runtime.configs[b.device]
      const matches = (config: DeviceConfig, ip: string) =>
        Boolean(
          config.ospf?.networks.some((network) =>
            ipInSubnet(ip, networkAddress(network.network, wildcardToMask(network.wildcard)), wildcardToMask(network.wildcard)),
          ),
        )
      if (matches(configA, a.ip) && matches(configB, b.ip)) {
        neighbors.get(a.device)?.add(b.device)
        neighbors.get(b.device)?.add(a.device)
      }
    }
  }
  return neighbors
}

export function wildcardToMask(wildcard: string) {
  if (!isValidIpv4(wildcard)) return '0.0.0.0'
  return wildcard
    .split('.')
    .map((part) => 255 - Number(part))
    .join('.')
}

function routesForRouter(
  runtime: Runtime,
  device: DeviceId,
  attachmentsList: Attachment[],
  neighbors: Map<DeviceId, Set<DeviceId>>,
): RouteEntry[] {
  const config = runtime.configs[device]
  const routes = [...connectedRoutes(config)]
  for (const route of config.routes) {
    routes.push({ ...route, kind: 'static' })
  }
  if (config.ospf) {
    const localSegments = new Set(
      Object.entries(config.interfaces)
        .filter(([, iface]) => iface.ip && iface.adminUp)
        .map(([port]) => {
          // Le segment local est retrouvé via les points de rattachement.
          return attachmentsList.find((item) => item.device === device && item.port === port)?.segment
        })
        .filter(Boolean) as string[],
    )
    for (const neighbor of neighbors.get(device) ?? []) {
      const neighborConfig = runtime.configs[neighbor]
      const neighborIp = attachmentsList.find(
        (item) => item.device === neighbor && item.segment && localSegments.has(item.segment),
      )?.ip
      if (!neighborIp) continue
      for (const route of connectedRoutes(neighborConfig)) {
        if (!routes.some((existing) => existing.network === route.network && existing.mask === route.mask)) {
          routes.push({ ...route, kind: 'ospf', nextHop: neighborIp })
        }
      }
    }
  }
  return routes
}

function aclDenies(
  runtime: Runtime,
  device: DeviceId,
  source: string,
  destination: string,
) {
  const config = runtime.configs[device]
  if (!config.acls.length) return false
  const applied = Object.values(config.interfaces).filter((iface) => iface.aclIn || iface.aclOut)
  if (!applied.length) return false
  const ruleMatches = (rule: AclRule) =>
    (rule.protocol === 'ip' || rule.protocol === 'icmp') &&
    (rule.source === 'any' || sameWildcardMatch(source, rule.source, rule.sourceWildcard)) &&
    (rule.destination === 'any' ||
      sameWildcardMatch(destination, rule.destination, rule.destinationWildcard))
  for (const iface of applied) {
    const aclId = iface.aclIn || iface.aclOut
    const rules = config.acls.filter((rule) => rule.id === aclId)
    for (const rule of rules) {
      if (ruleMatches(rule)) return rule.action === 'deny'
    }
  }
  return false
}

function sameWildcardMatch(ip: string, base: string, wildcard: string) {
  if (!isValidIpv4(ip) || !isValidIpv4(base) || !isValidIpv4(wildcard)) return false
  const wild = ipToNumber(wildcard)
  return (ipToNumber(ip) & ~wild) === (ipToNumber(base) & ~wild)
}

function addressOwner(attachmentsList: Attachment[], ip: string) {
  return attachmentsList.find((attachment) => attachment.ip === ip) ?? null
}

function natAllows(runtime: Runtime, device: DeviceId, source: string, target: string) {
  const config = runtime.configs[device]
  if (!config.nat.inside.length || !config.nat.outside.length || !config.nat.overloadAcl) return false
  const insideSubnets = config.nat.inside
    .map((port) => config.interfaces[port])
    .filter((iface) => iface?.ip)
  if (!insideSubnets.some((iface) => ipInSubnet(source, networkAddress(iface.ip, iface.mask), iface.mask))) {
    return false
  }
  if (insideSubnets.some((iface) => ipInSubnet(target, networkAddress(iface.ip, iface.mask), iface.mask))) {
    return false
  }
  const acl = config.acls.filter((rule) => rule.id === config.nat.overloadAcl)
  if (!acl.length) return false
  for (const rule of acl) {
    if (rule.action === 'deny') return false
    if (rule.source === 'any' || sameWildcardMatch(source, rule.source, rule.sourceWildcard)) return true
  }
  return false
}

function resolve(
  runtime: Runtime,
  segments: SegmentModel,
  attachmentsList: Attachment[],
  neighbors: Map<DeviceId, Set<DeviceId>>,
  from: DeviceId,
  target: string,
  sourceIp: string | null = null,
  visited = new Set<string>(),
): boolean {
  const key = `${from}->${target}->${sourceIp ?? ''}`
  if (visited.has(key)) return false
  visited.add(key)

  if (isHostDevice(from)) {
    const host = runtime.hosts[from]
    if (!host?.ip) return false
    if (host.ip === target) return true
    const sourceSegment = attachmentsList.find((attachment) => attachment.device === from)?.segment
    const targetAttachment = addressOwner(attachmentsList, target)
    if (sameSubnet(host.ip, host.mask, target) && targetAttachment) {
      return Boolean(sourceSegment && targetAttachment.segment === sourceSegment)
    }
    if (!host.gateway) return false
    const gateway = addressOwner(attachmentsList, host.gateway)
    if (!gateway) return false
    return resolve(
      runtime,
      segments,
      attachmentsList,
      neighbors,
      gateway.device,
      target,
      host.ip,
      visited,
    )
  }

  if (!isRouterDevice(from)) return false
  const config = runtime.configs[from]
  const origin = sourceIp ?? ''
  if (Object.values(config.interfaces).some((iface) => iface.ip === target && iface.adminUp)) {
    return true
  }
  if (origin && aclDenies(runtime, from, origin, target)) return false

  const routes = routesForRouter(runtime, from, attachmentsList, neighbors)
  const route = lookupRoute(routes, target)
  if (!route) {
    return Boolean(origin && natAllows(runtime, from, origin, target))
  }
  if (route.kind === 'connected') {
    const iface = route.port ? config.interfaces[route.port] : null
    const segment = iface
      ? segmentForRouterInterface(runtime, segments, from, route.port ?? '', iface)
      : null
    const targetAttachment = addressOwner(attachmentsList, target)
    return Boolean(segment && targetAttachment && targetAttachment.segment === segment)
  }
  const nextHop = route.nextHop
  if (!nextHop) return false
  const nextHopAttachment = addressOwner(attachmentsList, nextHop)
  if (!nextHopAttachment) return false
  const nextHopSegment = nextHopAttachment.segment
  const localSegment = Object.entries(config.interfaces).find(
    ([port, iface]) =>
      iface.adminUp &&
      iface.ip &&
      sameSubnet(iface.ip, iface.mask, nextHop) &&
      segmentForRouterInterface(runtime, segments, from, port, iface) === nextHopSegment,
  )
  if (!localSegment) return false
  return resolve(
    runtime,
    segments,
    attachmentsList,
    neighbors,
    nextHopAttachment.device,
    target,
    origin || nextHop,
    visited,
  )
}

export function pingFrom(runtime: Runtime, from: DeviceId, target: string) {
  const segments = buildSegments(runtime)
  const list = attachments(runtime, segments)
  const neighbors = ospfNeighbors(runtime, list)
  return resolve(runtime, segments, list, neighbors, from, target)
}

export function hostPing(runtime: Runtime, host: DeviceId, target: string) {
  return pingFrom(runtime, host, target)
}

// ---------------------------------------------------------------------------
// DHCP : attribution d'adresse depuis un routeur IOS ou un serveur
// ---------------------------------------------------------------------------
type DhcpCandidate = {
  network: string
  mask: string
  start: string
  end: string
  gateway: string
  dns: string
}

function candidatePools(runtime: Runtime, host: DeviceId): DhcpCandidate[] {
  const segments = buildSegments(runtime)
  const hostSegment = segmentForHost(runtime, segments, host)
  if (!hostSegment) return []
  const candidates: DhcpCandidate[] = []
  const segmentOf = (device: DeviceId, port: string, iface: InterfaceConfig) =>
    segmentForRouterInterface(runtime, segments, device, port, iface)

  for (const [device, config] of Object.entries(runtime.configs)) {
    if (!isRouterDevice(device)) continue
    for (const pool of config.dhcpPools) {
      const attached = Object.entries(config.interfaces).some(
        ([port, iface]) =>
          iface.adminUp &&
          iface.ip &&
          iface.mask &&
          networkAddress(iface.ip, iface.mask) === pool.network &&
          iface.mask === pool.mask &&
          segmentOf(device, port, iface) === hostSegment,
      )
      if (attached) {
        const prefix = maskToPrefix(pool.mask) ?? 24
        const size = prefix >= 24 ? 256 : 2 ** (32 - prefix)
        candidates.push({
          network: pool.network,
          mask: pool.mask,
          start: numberToIp(ipToNumber(pool.network) + 10),
          end: numberToIp(ipToNumber(pool.network) + size - 2),
          gateway: pool.defaultRouter,
          dns: pool.dnsServer,
        })
      }
    }
  }
  for (const [device, hostConfig] of Object.entries(runtime.hosts)) {
    const services = hostConfig.services
    if (!services?.dhcp.enabled) continue
    if (segmentForHost(runtime, segments, device) !== hostSegment) continue
    const pool = services.dhcp.pool
    if (!pool.network) continue
    candidates.push({
      network: pool.network,
      mask: pool.mask,
      start: pool.start,
      end: pool.end,
      gateway: pool.gateway,
      dns: pool.dns,
    })
  }
  // Relais DHCP : une interface de routeur du segment peut pointer vers un
  // serveur DHCP situé sur un autre VLAN ou derrière un WAN.
  const attachmentList = attachments(runtime, segments)
  for (const [device, config] of Object.entries(runtime.configs)) {
    if (!isRouterDevice(device)) continue
    for (const [port, iface] of Object.entries(config.interfaces)) {
      if (!iface.adminUp || !iface.ip || !iface.helperAddress) continue
      if (segmentOf(device, port, iface) !== hostSegment) continue
      const helper = attachmentList.find((attachment) => attachment.ip === iface.helperAddress)
      if (!helper || !isHostDevice(helper.device)) continue
      const services = runtime.hosts[helper.device]?.services
      if (!services?.dhcp.enabled || !services.dhcp.pool.network) continue
      candidates.push({ ...services.dhcp.pool })
    }
  }
  return candidates
}

export function dhcpAssignment(runtime: Runtime, host: DeviceId): HostConfig | null {
  if (!isHostDevice(host)) return null
  const pools = candidatePools(runtime, host)
  if (!pools.length) return null
  const used = new Set<string>()
  for (const config of Object.values(runtime.configs)) {
    for (const iface of Object.values(config.interfaces)) {
      if (iface.ip) used.add(iface.ip)
    }
  }
  for (const [device, hostConfig] of Object.entries(runtime.hosts)) {
    if (device !== host && hostConfig.ip) used.add(hostConfig.ip)
  }
  for (const pool of pools) {
    const prefix = maskToPrefix(pool.mask) ?? 24
    const hostBits = 32 - prefix
    const size = hostBits >= 8 ? 256 : 2 ** hostBits
    const networkValue = ipToNumber(pool.network)
    const startValue = pool.start && isValidIpv4(pool.start) ? ipToNumber(pool.start) : networkValue + 10
    const endValue = pool.end && isValidIpv4(pool.end) ? ipToNumber(pool.end) : networkValue + size - 2
    for (let value = startValue; value <= endValue; value += 1) {
      const ip = numberToIp(value)
      if (used.has(ip)) continue
      if (ip === pool.network) continue
      return {
        ip,
        mask: pool.mask,
        gateway: pool.gateway,
        dns: pool.dns,
        dhcp: true,
        services: null,
      }
    }
  }
  return null
}

export function hostMac(runtime: Runtime, device: DeviceId) {
  const host = runtime.hosts[device]
  const hash = ipToNumber(host?.ip || '0.0.0.0').toString(16).padStart(8, '0')
  return `0c44.${hash.slice(0, 4)}.${hash.slice(4, 8)}`
}
