// Définition des labos par domaine CCNA 200-301 et de leurs missions.
import {
  createDeviceConfig,
  createHostConfig,
  createServerServices,
  DEVICES,
  hostPing,
  isHostDevice,
  pingFrom,
  type DeviceId,
  type Link,
  type Runtime,
} from './network'

export type MissionContext = Runtime & {
  ping: (from: DeviceId, target: string) => boolean
  hostPing: (host: DeviceId, target: string) => boolean
}

export type Mission = {
  title: string
  description: string
  objective: string
  hint: string
  kind: 'lab' | 'quiz'
  question?: string
  answers?: { label: string; explanation: string }[]
  correctAnswer?: number
  check?: (ctx: MissionContext) => boolean
  success?: string
}

export type Lab = {
  id: string
  domain: string
  title: string
  subtitle: string
  difficulty: string
  deviceIds: DeviceId[]
  positions: Record<DeviceId, { x: number; y: number }>
  startPosition: { x: number; y: number }
  initialLinks?: Link[]
  setup?: (runtime: Runtime) => void
  missions: Mission[]
}

// ---------------------------------------------------------------------------
// Petits prédicats partagés par les missions
// ---------------------------------------------------------------------------
const hasLink = (ctx: MissionContext, a: DeviceId, ap: string, b: DeviceId, bp: string) =>
  ctx.links.some(
    (link) =>
      (link.a.device === a && link.a.port === ap && link.b.device === b && link.b.port === bp) ||
      (link.a.device === b && link.a.port === bp && link.b.device === a && link.b.port === ap),
  )

const up = (ctx: MissionContext, device: DeviceId, port: string) =>
  Boolean(ctx.configs[device]?.interfaces[port]?.adminUp)

const iface = (ctx: MissionContext, device: DeviceId, port: string) =>
  ctx.configs[device]?.interfaces[port]

const hasIp = (ctx: MissionContext, device: DeviceId, port: string, ip: string, mask: string) => {
  const config = iface(ctx, device, port)
  return Boolean(config && config.ip === ip && config.mask === mask && config.adminUp)
}

const accessOk = (ctx: MissionContext, device: DeviceId, port: string, vlan: string) => {
  const config = iface(ctx, device, port)
  return Boolean(
    config &&
      config.switchportMode === 'access' &&
      config.accessVlan === vlan &&
      config.adminUp,
  )
}

const trunkOk = (ctx: MissionContext, device: DeviceId, port: string, vlans: string[]) => {
  const config = iface(ctx, device, port)
  if (!config || config.switchportMode !== 'trunk' || !config.adminUp) return false
  const allowed = config.allowedVlans === 'all' ? vlans : config.allowedVlans.split(',')
  return vlans.every((vlan) => allowed.includes(vlan))
}

const subinterfaceOk = (
  ctx: MissionContext,
  device: DeviceId,
  port: string,
  vlan: string,
  ip: string,
) => {
  const config = iface(ctx, device, port)
  return Boolean(config && config.dot1q === vlan && config.ip === ip && config.adminUp)
}

// ---------------------------------------------------------------------------
// Prédicats partagés par les grands labos d'intégration
// ---------------------------------------------------------------------------
const hasVlans = (ctx: MissionContext, device: DeviceId, vlans: string[]) =>
  vlans.every((vlan) => ctx.configs[device]?.vlans.includes(vlan))

const vlanNamed = (ctx: MissionContext, device: DeviceId, vlan: string, name: string) =>
  (ctx.configs[device]?.vlanNames[vlan] ?? '').toUpperCase() === name.toUpperCase()

const portSecurityOk = (
  ctx: MissionContext,
  device: DeviceId,
  port: string,
  maximum: number,
) => {
  const security = iface(ctx, device, port)?.portSecurity
  return Boolean(
    security && security.enabled && security.maximum === maximum && security.violation === 'shutdown',
  )
}

const sshOk = (ctx: MissionContext, device: DeviceId, user = 'admin') => {
  const config = ctx.configs[device]
  return Boolean(
    config &&
      config.domainName &&
      config.username === user &&
      config.enableSecret &&
      config.vtySsh,
  )
}

const serverAddressOk = (
  ctx: MissionContext,
  device: DeviceId,
  ip: string,
  gateway: string,
  dns: string,
) => {
  const host = ctx.hosts[device]
  return Boolean(
    host &&
      host.ip === ip &&
      host.mask === '255.255.255.0' &&
      host.gateway === gateway &&
      host.dns === dns,
  )
}

const hostIpOk = (
  ctx: MissionContext,
  device: DeviceId,
  ip: string,
  gateway: string,
) => {
  const host = ctx.hosts[device]
  return Boolean(
    host && host.ip === ip && host.mask === '255.255.255.0' && host.gateway === gateway,
  )
}

const serverDhcpPoolOk = (
  ctx: MissionContext,
  device: DeviceId,
  network: string,
  start: string,
  end: string,
  gateway: string,
  dns: string,
) => {
  const services = ctx.hosts[device]?.services
  if (!services?.dhcp.enabled) return false
  const pool = services.dhcp.pool
  return (
    pool.network === network &&
    pool.mask === '255.255.255.0' &&
    pool.start === start &&
    pool.end === end &&
    pool.gateway === gateway &&
    pool.dns === dns
  )
}

const dnsRecordOk = (ctx: MissionContext, device: DeviceId, name: string, ip: string) => {
  const services = ctx.hosts[device]?.services
  return Boolean(
    services?.dns.enabled &&
      services.dns.records.some(
        (record) => record.name.toLowerCase() === name.toLowerCase() && record.ip === ip,
      ),
  )
}

const httpOk = (ctx: MissionContext, device: DeviceId) =>
  Boolean(ctx.hosts[device]?.services?.http.enabled)

// Vérifie une adresse obtenue en DHCP : bon sous-réseau, plage facultative,
// passerelle et DNS fournis par le pool.
const dhcpHostOk = (
  ctx: MissionContext,
  device: DeviceId,
  prefix: string,
  gateway: string,
  dns: string,
  range?: [number, number],
) => {
  const host = ctx.hosts[device]
  if (!host?.ip || !host.dhcp) return false
  const octets = host.ip.split('.')
  if (octets.length !== 4) return false
  if (`${octets[0]}.${octets[1]}.${octets[2]}` !== prefix) return false
  const last = Number(octets[3])
  if (!(last > 0 && last < 255)) return false
  if (range && (last < range[0] || last > range[1])) return false
  return host.gateway === gateway && host.dns === dns
}

const dhcpPoolOk = (
  ctx: MissionContext,
  device: DeviceId,
  network: string,
  defaultRouter: string,
  dnsServer: string,
) =>
  ctx.configs[device].dhcpPools.some(
    (pool) =>
      pool.network === network &&
      pool.mask === '255.255.255.0' &&
      pool.defaultRouter === defaultRouter &&
      pool.dnsServer === dnsServer,
  )

const natOverloadOk = (
  ctx: MissionContext,
  device: DeviceId,
  insidePorts: string[],
  outsidePort: string,
  aclId: string,
  subnets: string[],
) => {
  const config = ctx.configs[device]
  if (!config) return false
  const permits = config.acls.filter((rule) => rule.id === aclId && rule.action === 'permit')
  return Boolean(
    insidePorts.every((port) => config.nat.inside.includes(port)) &&
      config.nat.outside.includes(outsidePort) &&
      config.nat.overloadAcl === aclId &&
      subnets.every((network) =>
        permits.some(
          (rule) => rule.source === network && rule.sourceWildcard === '0.0.0.255',
        ),
      ),
  )
}

const routeOk = (
  ctx: MissionContext,
  device: DeviceId,
  network: string,
  mask: string,
  nextHop: string,
) =>
  ctx.configs[device].routes.some(
    (route) => route.network === network && route.mask === mask && route.nextHop === nextHop,
  )

const quiz = (
  title: string,
  description: string,
  objective: string,
  hint: string,
  question: string,
  answers: { label: string; explanation: string }[],
  correctAnswer: number,
): Mission => ({
  title,
  description,
  objective,
  hint,
  kind: 'quiz',
  question,
  answers,
  correctAnswer,
})

const link = (a: DeviceId, ap: string, b: DeviceId, bp: string): Link => ({
  id: `${a}-${ap}-${b}-${bp}`,
  a: { device: a, port: ap },
  b: { device: b, port: bp },
})

const setHost = (
  runtime: Runtime,
  device: DeviceId,
  ip: string,
  gateway: string,
  dns = gateway,
) => {
  runtime.hosts[device] = { ...runtime.hosts[device], ip, gateway, dns, mask: '255.255.255.0' }
}

const setIface = (
  runtime: Runtime,
  device: DeviceId,
  port: string,
  values: Partial<Runtime['configs'][DeviceId]['interfaces'][string]>,
) => {
  runtime.configs[device].interfaces[port] = {
    ...runtime.configs[device].interfaces[port],
    ...values,
  }
}

// ---------------------------------------------------------------------------
// Les labos
// ---------------------------------------------------------------------------
export const LABS: Lab[] = [
  {
    id: 'fundamentals',
    domain: '1. Fondamentaux réseau',
    title: 'Le local technique',
    subtitle: 'Câblage, interfaces et adressage IPv4',
    difficulty: 'DÉBUTANT',
    deviceIds: ['r1', 'sw1', 'pc1'],
    positions: { r1: { x: 34, y: 32 }, sw1: { x: 57, y: 50 }, pc1: { x: 80, y: 54 } },
    startPosition: { x: 10, y: 78 },
    missions: [
      {
        title: 'Établir un lien Ethernet',
        description: 'Raccordez R1 à SW-01 en Ethernet puis activez les deux interfaces.',
        objective: 'Relier G0/0 à Gi0/1 et activer les interfaces',
        hint: 'Reliez R1 G0/0 à SW-01 Gi0/1. Dans la console : enable → conf t → interface g0/0 → no shutdown, puis interface gi0/1 → no shutdown. Vérifiez avec show ip interface brief.',
        kind: 'lab',
        check: (ctx) =>
          hasLink(ctx, 'r1', 'G0/0', 'sw1', 'Gi0/1') && up(ctx, 'r1', 'G0/0') && up(ctx, 'sw1', 'Gi0/1'),
      },
      {
        title: 'Adresser le routeur',
        description: 'Configurez l’interface G0/0 de R1 dans le réseau 192.168.10.0/24.',
        objective: 'G0/0 = 192.168.10.1/24 et interface active',
        hint: 'conf t → interface g0/0 → ip address 192.168.10.1 255.255.255.0 → no shutdown.',
        kind: 'lab',
        check: (ctx) => hasIp(ctx, 'r1', 'G0/0', '192.168.10.1', '255.255.255.0'),
      },
      {
        title: 'Adresser le poste client',
        description: 'Reliez PC-01 au commutateur puis donnez-lui une adresse valide.',
        objective: 'PC-01 = 192.168.10.10/24, passerelle 192.168.10.1',
        hint: 'Câblez PC-01 Fa0 à SW-01 Fa0/1, activez Fa0/1 sur le switch, puis cliquez sur PC-01 pour saisir 192.168.10.10 et la passerelle 192.168.10.1.',
        kind: 'lab',
        check: (ctx) =>
          hasLink(ctx, 'pc1', 'Fa0', 'sw1', 'Fa0/1') &&
          up(ctx, 'sw1', 'Fa0/1') &&
          ctx.hosts.pc1?.ip === '192.168.10.10' &&
          ctx.hosts.pc1?.gateway === '192.168.10.1' &&
          ctx.hostPing('pc1', '192.168.10.1'),
      },
      quiz(
        'Identifier IPv4',
        'Un poste doit communiquer dans le réseau 192.168.10.0/24.',
        'Choisir une adresse IPv4 valide pour le poste',
        'Une adresse hôte appartient au même sous-réseau et n’est ni l’adresse réseau ni le broadcast.',
        'Quelle adresse peut être attribuée à un poste de ce réseau ?',
        [
          { label: '192.168.10.25', explanation: 'Adresse hôte valide dans 192.168.10.0/24.' },
          { label: '192.168.11.25', explanation: 'Cette adresse est dans un autre sous-réseau /24.' },
          { label: '192.168.10.255', explanation: 'C’est l’adresse de broadcast du /24.' },
        ],
        0,
      ),
      quiz(
        'Calculer un sous-réseau',
        'Déterminez le masque correspondant à un préfixe IPv4 /24.',
        'Associer le préfixe à son masque décimal',
        'Un préfixe /24 réserve 24 bits au réseau et laisse 8 bits aux hôtes.',
        'Quel masque décimal correspond à /24 ?',
        [
          { label: '255.255.0.0', explanation: 'Ce masque correspond à /16.' },
          { label: '255.255.255.0', explanation: 'Exact : 24 bits à 1 donnent 255.255.255.0.' },
          { label: '255.255.255.252', explanation: 'Ce masque correspond à /30.' },
        ],
        1,
      ),
    ],
  },
  {
    id: 'switching',
    domain: '2. Accès réseau',
    title: 'VLAN et trunk 802.1Q',
    subtitle: 'Segmenter un réseau commuté sur deux switches',
    difficulty: 'INTERMÉDIAIRE',
    deviceIds: ['sw1', 'sw2', 'pc1', 'pc2'],
    positions: {
      sw1: { x: 36, y: 46 },
      sw2: { x: 68, y: 28 },
      pc1: { x: 16, y: 74 },
      pc2: { x: 84, y: 62 },
    },
    startPosition: { x: 7, y: 58 },
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.10.10', '', '')
      setHost(runtime, 'pc2', '192.168.10.20', '', '')
    },
    missions: [
      {
        title: 'Câbler les postes et le trunk',
        description: 'Reliez chaque poste à son commutateur et reliez les deux commutateurs.',
        objective: 'PC-01↔SW-01 Fa0/1, PC-02↔SW-02 Fa0/1, SW-01 Gi0/2↔SW-02 Gi0/2',
        hint: 'Cliquez sur les ports pour créer les câbles. Le lien entre switches servira de trunk.',
        kind: 'lab',
        check: (ctx) =>
          hasLink(ctx, 'pc1', 'Fa0', 'sw1', 'Fa0/1') &&
          hasLink(ctx, 'pc2', 'Fa0', 'sw2', 'Fa0/1') &&
          hasLink(ctx, 'sw1', 'Gi0/2', 'sw2', 'Gi0/2'),
      },
      {
        title: 'Créer les VLAN',
        description: 'Créez les VLAN 10 (BUREAU) et 20 (SERVEURS) sur les deux commutateurs.',
        objective: 'VLAN 10 et 20 présents sur SW-01 et SW-02',
        hint: 'SW-01 : conf t → vlan 10 → name BUREAU → exit → vlan 20 → name SERVEURS. Répétez sur SW-02.',
        kind: 'lab',
        check: (ctx) =>
          ['sw1', 'sw2'].every(
            (device) =>
              ctx.configs[device].vlans.includes('10') && ctx.configs[device].vlans.includes('20'),
          ),
      },
      {
        title: 'Affecter les ports d’accès',
        description: 'Placez chaque poste dans le VLAN 10 sur son commutateur.',
        objective: 'Fa0/1 en mode access VLAN 10 sur SW-01 et SW-02',
        hint: 'interface fa0/1 → switchport mode access → switchport access vlan 10 → no shutdown.',
        kind: 'lab',
        check: (ctx) =>
          accessOk(ctx, 'sw1', 'Fa0/1', '10') && accessOk(ctx, 'sw2', 'Fa0/1', '10'),
      },
      {
        title: 'Configurer le trunk 802.1Q',
        description: 'Transportez les VLAN 10 et 20 entre les deux commutateurs.',
        objective: 'Gi0/2 en trunk, VLAN autorisés 10,20, sur les deux switches',
        hint: 'interface gi0/2 → switchport mode trunk → switchport trunk allowed vlan 10,20 → no shutdown. Vérifiez avec show interfaces trunk.',
        kind: 'lab',
        check: (ctx) =>
          trunkOk(ctx, 'sw1', 'Gi0/2', ['10', '20']) && trunkOk(ctx, 'sw2', 'Gi0/2', ['10', '20']),
      },
      {
        title: 'Tester la connectivité du VLAN',
        description: 'Les deux postes sont dans le VLAN 10 : ils doivent communiquer à travers le trunk.',
        objective: 'PC-01 doit joindre PC-02 (192.168.10.20)',
        hint: 'Sur PC-01, tapez ping 192.168.10.20. Si le trunk ou les ports d’accès sont mal configurés, le ping échoue.',
        kind: 'lab',
        check: (ctx) => ctx.hostPing('pc1', '192.168.10.20'),
      },
      quiz(
        'Comprendre le VLAN natif',
        'Le VLAN natif transporte le trafic non étiqueté sur un trunk.',
        'Identifier le comportement du VLAN natif',
        'Sur un trunk 802.1Q, les trames sans étiquette sont rattachées au VLAN natif.',
        'Quel VLAN transporte les trames non étiquetées sur un trunk 802.1Q ?',
        [
          { label: 'Le VLAN natif', explanation: 'Exact : les trames non étiquetées appartiennent au VLAN natif (VLAN 1 par défaut).' },
          { label: 'Le VLAN 0', explanation: 'Le VLAN 0 n’est pas le VLAN natif par défaut.' },
          { label: 'Tous les VLAN autorisés', explanation: 'Une trame non étiquetée n’est rattachée qu’au VLAN natif.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'intervlan',
    domain: '2. Accès réseau',
    title: 'Routage inter-VLAN',
    subtitle: 'Router-on-a-stick avec sous-interfaces 802.1Q',
    difficulty: 'INTERMÉDIAIRE',
    deviceIds: ['r1', 'sw1', 'pc1', 'pc2'],
    positions: {
      r1: { x: 38, y: 30 },
      sw1: { x: 55, y: 52 },
      pc1: { x: 72, y: 76 },
      pc2: { x: 86, y: 38 },
    },
    startPosition: { x: 8, y: 84 },
    initialLinks: [link('r1', 'G0/0', 'sw1', 'Gi0/1'), link('pc1', 'Fa0', 'sw1', 'Fa0/1'), link('pc2', 'Fa0', 'sw1', 'Fa0/2')],
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.10.10', '192.168.10.1')
      setHost(runtime, 'pc2', '192.168.20.20', '192.168.20.1')
      runtime.configs.sw1.vlans = ['1', '10', '20']
      runtime.configs.sw1.vlanNames = { '1': 'default', '10': 'BUREAU', '20': 'SERVEURS' }
    },
    missions: [
      {
        title: 'Préparer le commutateur',
        description: 'Créez les VLAN 10 et 20, affectez Fa0/1 au VLAN 10 et Fa0/2 au VLAN 20.',
        objective: 'VLAN 10/20 créés et ports d’accès correctement affectés',
        hint: 'conf t → vlan 10 → vlan 20, puis interface fa0/1 → switchport mode access → switchport access vlan 10, et fa0/2 → vlan 20. Activez les ports.',
        kind: 'lab',
        check: (ctx) =>
          ctx.configs.sw1.vlans.includes('10') &&
          ctx.configs.sw1.vlans.includes('20') &&
          accessOk(ctx, 'sw1', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw1', 'Fa0/2', '20'),
      },
      {
        title: 'Configurer le trunk vers R1',
        description: 'Le port Gi0/1 relié au routeur doit transporter les deux VLAN.',
        objective: 'Gi0/1 en trunk, VLAN 10 et 20 autorisés, interface active',
        hint: 'interface gi0/1 → switchport mode trunk → switchport trunk allowed vlan 10,20 → no shutdown.',
        kind: 'lab',
        check: (ctx) => trunkOk(ctx, 'sw1', 'Gi0/1', ['10', '20']),
      },
      {
        title: 'Créer les sous-interfaces du routeur',
        description: 'Configurez G0/0.10 et G0/0.20 avec encapsulation 802.1Q et passerelle de chaque VLAN.',
        objective: 'G0/0.10 = 192.168.10.1/24 (dot1Q 10) et G0/0.20 = 192.168.20.1/24 (dot1Q 20)',
        hint: 'interface g0/0.10 → encapsulation dot1Q 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown. Idem pour g0/0.20 avec le VLAN 20.',
        kind: 'lab',
        check: (ctx) =>
          subinterfaceOk(ctx, 'r1', 'G0/0.10', '10', '192.168.10.1') &&
          subinterfaceOk(ctx, 'r1', 'G0/0.20', '20', '192.168.20.1'),
      },
      {
        title: 'Tester le routage inter-VLAN',
        description: 'PC-01 (VLAN 10) doit joindre PC-02 (VLAN 20) grâce au routeur.',
        objective: 'PC-01 doit joindre 192.168.20.20',
        hint: 'Sur PC-01, tapez ping 192.168.20.20. Vérifiez les passerelles des deux postes et les sous-interfaces.',
        kind: 'lab',
        check: (ctx) => ctx.hostPing('pc1', '192.168.20.20'),
      },
      quiz(
        'Router-on-a-stick',
        'Une seule interface physique transporte plusieurs VLAN étiquetés.',
        'Reconnaître le principe du routage inter-VLAN par sous-interfaces',
        'Chaque sous-interface est associée à un VLAN par encapsulation dot1Q.',
        'Comment un routeur relie-t-il plusieurs VLAN sur une seule interface physique ?',
        [
          { label: 'Avec des sous-interfaces et l’encapsulation dot1Q', explanation: 'Exact : chaque sous-interface porte un VLAN étiqueté 802.1Q.' },
          { label: 'En désactivant le trunk', explanation: 'Sans trunk, les VLAN ne sont pas transportés.' },
          { label: 'Avec une adresse IP unique pour tous les VLAN', explanation: 'Chaque VLAN a besoin de sa propre passerelle.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'routing',
    domain: '3. Connectivité IP',
    title: 'Routage statique et OSPF',
    subtitle: 'Relier deux sites avec deux routeurs',
    difficulty: 'INTERMÉDIAIRE',
    deviceIds: ['r1', 'r2', 'sw1', 'pc1', 'srv1'],
    positions: {
      r1: { x: 38, y: 34 },
      r2: { x: 68, y: 20 },
      sw1: { x: 28, y: 70 },
      pc1: { x: 10, y: 86 },
      srv1: { x: 84, y: 44 },
    },
    startPosition: { x: 7, y: 64 },
    initialLinks: [
      link('r1', 'G0/1', 'r2', 'G0/1'),
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('pc1', 'Fa0', 'sw1', 'Fa0/1'),
      link('r2', 'G0/0', 'srv1', 'Fa0'),
    ],
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.10.10', '192.168.10.1')
      setHost(runtime, 'srv1', '10.0.2.10', '10.0.2.1')
      runtime.hosts.srv1.services = createServerServices()
    },
    missions: [
      {
        title: 'Adresser les interfaces',
        description: 'Configurez les LAN et le lien point à point entre R1 et R2.',
        objective: 'R1 : 192.168.10.1/24 et 10.0.1.1/24 — R2 : 10.0.1.2/24 et 10.0.2.1/24',
        hint: 'R1 G0/0 = 192.168.10.1/24, G0/1 = 10.0.1.1/24. R2 G0/1 = 10.0.1.2/24, G0/0 = 10.0.2.1/24. Pensez à no shutdown partout, y compris Gi0/1 et Fa0/1 du switch.',
        kind: 'lab',
        check: (ctx) =>
          hasIp(ctx, 'r1', 'G0/0', '192.168.10.1', '255.255.255.0') &&
          hasIp(ctx, 'r1', 'G0/1', '10.0.1.1', '255.255.255.0') &&
          hasIp(ctx, 'r2', 'G0/1', '10.0.1.2', '255.255.255.0') &&
          hasIp(ctx, 'r2', 'G0/0', '10.0.2.1', '255.255.255.0') &&
          up(ctx, 'sw1', 'Gi0/1') &&
          up(ctx, 'sw1', 'Fa0/1'),
      },
      {
        title: 'Ajouter les routes statiques',
        description: 'Chaque routeur doit connaître le LAN distant de l’autre.',
        objective: 'R1 → 10.0.2.0/24 via 10.0.1.2 ; R2 → 192.168.10.0/24 via 10.0.1.1',
        hint: 'R1 : ip route 10.0.2.0 255.255.255.0 10.0.1.2. R2 : ip route 192.168.10.0 255.255.255.0 10.0.1.1.',
        kind: 'lab',
        check: (ctx) =>
          routeOk(ctx, 'r1', '10.0.2.0', '255.255.255.0', '10.0.1.2') &&
          routeOk(ctx, 'r2', '192.168.10.0', '255.255.255.0', '10.0.1.1') &&
          ctx.hostPing('pc1', '10.0.2.10'),
      },
      {
        title: 'Passer à OSPF',
        description: 'Supprimez les routes statiques et activez OSPF en aire unique sur les deux routeurs.',
        objective: 'OSPF actif sur R1 et R2, aucune route statique, PC-01 joint SRV-01',
        hint: 'no ip route ... sur les deux routeurs, puis router ospf 1 → network 192.168.10.0 0.0.0.255 area 0, network 10.0.1.0 0.0.0.255 area 0 sur R1, et les réseaux de R2 sur R2.',
        kind: 'lab',
        check: (ctx) =>
          Boolean(
            ctx.configs.r1.ospf &&
              ctx.configs.r2.ospf &&
              ctx.configs.r1.ospf.networks.length > 0 &&
              ctx.configs.r2.ospf.networks.length > 0 &&
              ctx.configs.r1.routes.length === 0 &&
              ctx.configs.r2.routes.length === 0 &&
              ctx.hostPing('pc1', '10.0.2.10'),
          ),
      },
      {
        title: 'Vérifier OSPF',
        description: 'Affichez les voisins OSPF et la table de routage.',
        objective: 'R1 doit voir R2 comme voisin OSPF',
        hint: 'show ip ospf neighbor et show ip route. Les réseaux distants doivent apparaître avec le code O.',
        kind: 'lab',
        check: (ctx) => Boolean(ctx.configs.r1.ospf && ctx.configs.r2.ospf && ctx.hostPing('pc1', '10.0.2.10')),
      },
      quiz(
        'Choisir la meilleure route',
        'Le routeur compare d’abord la longueur du préfixe, puis la distance administrative et la métrique.',
        'Comprendre la décision de routage',
        'La correspondance la plus longue est prioritaire avant toute autre considération.',
        'Un routeur reçoit une route /24 et une route /16 vers la même destination. Laquelle utilise-t-il ?',
        [
          { label: 'La route /24', explanation: 'Exact : la correspondance la plus longue gagne.' },
          { label: 'La route /16', explanation: 'Le préfixe le plus court n’est pas prioritaire.' },
          { label: 'Les deux en même temps', explanation: 'Une seule route est retenue pour le transfert.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'services',
    domain: '4. Services IP',
    title: 'DHCP, DNS et serveurs',
    subtitle: 'Attribution automatique et résolution de noms',
    difficulty: 'INTERMÉDIAIRE',
    deviceIds: ['r1', 'sw1', 'srv1', 'web1', 'pc1', 'pc2'],
    positions: {
      r1: { x: 36, y: 30 },
      sw1: { x: 52, y: 52 },
      srv1: { x: 74, y: 24 },
      web1: { x: 89, y: 36 },
      pc1: { x: 62, y: 82 },
      pc2: { x: 82, y: 66 },
    },
    startPosition: { x: 8, y: 84 },
    initialLinks: [
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('srv1', 'Fa0', 'sw1', 'Fa0/1'),
      link('pc1', 'Fa0', 'sw1', 'Fa0/2'),
      link('pc2', 'Fa0', 'sw1', 'Fa0/3'),
      link('r1', 'G0/1', 'web1', 'Fa0'),
    ],
    setup: (runtime) => {
      setHost(runtime, 'srv1', '192.168.10.2', '192.168.10.1', '192.168.10.2')
      runtime.hosts.srv1.services = createServerServices()
      runtime.hosts.srv1.services.dhcp.enabled = false
      runtime.hosts.srv1.services.dhcp.pool = {
        network: '192.168.10.0',
        mask: '255.255.255.0',
        start: '192.168.10.100',
        end: '192.168.10.150',
        gateway: '192.168.10.1',
        dns: '192.168.10.2',
      }
      setIface(runtime, 'r1', 'G0/0', { ip: '192.168.10.1', mask: '255.255.255.0', adminUp: true })
      setIface(runtime, 'sw1', 'Gi0/1', { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      setIface(runtime, 'sw1', 'Fa0/1', { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      setIface(runtime, 'sw1', 'Fa0/2', { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      setIface(runtime, 'sw1', 'Fa0/3', { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      setIface(runtime, 'r1', 'G0/1', { ip: '203.0.113.1', mask: '255.255.255.0', adminUp: true })
      setHost(runtime, 'web1', '203.0.113.10', '203.0.113.1')
      runtime.hosts.web1.services = createServerServices()
      runtime.hosts.web1.services.http.enabled = true
      runtime.hosts.web1.services.http.page = '<h1>Serveur public Netlab</h1>'
    },
    missions: [
      {
        title: 'Activer le service DHCP',
        description: 'Le serveur SRV-01 est en ligne. Vérifiez son adresse puis activez son service DHCP.',
        objective: 'SRV-01 = 192.168.10.2/24, passerelle 192.168.10.1, service DHCP actif',
        hint: 'Cliquez sur SRV-01 : vérifiez l’adresse, la passerelle et activez le service DHCP avec la plage 192.168.10.100 à 192.168.10.150.',
        kind: 'lab',
        check: (ctx) =>
          ctx.hosts.srv1?.ip === '192.168.10.2' &&
          ctx.hosts.srv1?.gateway === '192.168.10.1' &&
          Boolean(ctx.hosts.srv1?.services?.dhcp.enabled),
      },
      {
        title: 'Obtenir une adresse automatiquement',
        description: 'PC-01 et PC-02 doivent récupérer une adresse auprès du serveur DHCP.',
        objective: 'PC-01 et PC-02 obtiennent une adresse entre .100 et .150',
        hint: 'Cliquez sur chaque poste puis sur « Obtenir une adresse via DHCP ». Vous pouvez aussi taper ipconfig /renew dans la console du poste.',
        kind: 'lab',
        check: (ctx) =>
          ['pc1', 'pc2'].every((device) => {
            const host = ctx.hosts[device]
            if (!host?.ip) return false
            const last = Number(host.ip.split('.').pop())
            return (
              host.ip.startsWith('192.168.10.') &&
              last >= 100 &&
              last <= 150 &&
              host.gateway === '192.168.10.1' &&
              host.dns === '192.168.10.2'
            )
          }),
      },
      {
        title: 'Ajouter un enregistrement DNS',
        description: 'Le serveur doit résoudre le nom srv1.lab vers son adresse.',
        objective: 'Enregistrement A srv1.lab → 192.168.10.2 actif',
        hint: 'Cliquez sur SRV-01, activez le service DNS et ajoutez l’enregistrement srv1.lab → 192.168.10.2. Testez ensuite nslookup srv1.lab depuis un poste.',
        kind: 'lab',
        check: (ctx) =>
          Boolean(
            ctx.hosts.srv1?.services?.dns.enabled &&
              ctx.hosts.srv1?.services.dns.records.some(
                (record) => record.name === 'srv1.lab' && record.ip === '192.168.10.2',
              ),
          ),
      },
      {
        title: 'Tester les services',
        description: 'Un poste doit joindre le serveur et résoudre son nom.',
        objective: 'PC-01 joint 192.168.10.2 et résout srv1.lab',
        hint: 'Sur PC-01 : ping 192.168.10.2 puis nslookup srv1.lab. Si le DHCP n’a pas fourni de DNS, configurez-le manuellement sur le poste.',
        kind: 'lab',
        check: (ctx) => ctx.hostPing('pc1', '192.168.10.2'),
      },
      {
        title: 'Partager une adresse publique (PAT)',
        description: 'Les postes privés doivent joindre le serveur public via une seule adresse IPv4.',
        objective: 'NAT avec surcharge configuré sur R1 et ping vers 203.0.113.10 réussi',
        hint: 'R1 : access-list 1 permit 192.168.10.0 0.0.0.255 → interface g0/0 → ip nat inside → interface g0/1 → ip nat outside → ip nat inside source list 1 interface g0/1 overload. Vérifiez avec show ip nat translations.',
        kind: 'lab',
        check: (ctx) =>
          ctx.configs.r1.nat.inside.includes('G0/0') &&
          ctx.configs.r1.nat.outside.includes('G0/1') &&
          ctx.configs.r1.nat.overloadAcl === '1' &&
          ctx.configs.r1.acls.some((rule) => rule.id === '1' && rule.action === 'permit') &&
          ctx.hostPing('pc1', '203.0.113.10'),
      },
      quiz(
        'DHCP : rôle et messages',
        'DHCP fournit automatiquement adresse, masque, passerelle et DNS.',
        'Reconnaître le rôle du protocole DHCP',
        'DHCP distribue les paramètres IP aux clients qui en font la demande.',
        'Quel service attribue automatiquement une configuration IP aux postes ?',
        [
          { label: 'DHCP', explanation: 'Exact : DHCP fournit adresse, masque, passerelle et DNS.' },
          { label: 'DNS', explanation: 'DNS résout les noms de domaine en adresses IP.' },
          { label: 'NTP', explanation: 'NTP synchronise les horloges.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'security',
    domain: '5. Sécurité',
    title: 'ACL, port security et SSH',
    subtitle: 'Contrôler les flux et l’accès aux équipements',
    difficulty: 'AVANCÉ',
    deviceIds: ['r1', 'sw1', 'pc1', 'pc2', 'srv1'],
    positions: {
      r1: { x: 38, y: 30 },
      sw1: { x: 54, y: 50 },
      pc1: { x: 12, y: 74 },
      pc2: { x: 70, y: 80 },
      srv1: { x: 86, y: 42 },
    },
    startPosition: { x: 7, y: 60 },
    initialLinks: [
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('pc1', 'Fa0', 'sw1', 'Fa0/1'),
      link('pc2', 'Fa0', 'sw1', 'Fa0/2'),
      link('r1', 'G0/1', 'srv1', 'Fa0'),
    ],
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.10.10', '192.168.10.1')
      setHost(runtime, 'pc2', '192.168.10.11', '192.168.10.1')
      setHost(runtime, 'srv1', '192.168.20.50', '192.168.20.1')
      runtime.hosts.srv1.services = createServerServices()
      setIface(runtime, 'r1', 'G0/0', { ip: '192.168.10.1', mask: '255.255.255.0', adminUp: true })
      setIface(runtime, 'r1', 'G0/1', { ip: '192.168.20.1', mask: '255.255.255.0', adminUp: true })
      for (const port of ['Gi0/1', 'Fa0/1', 'Fa0/2']) {
        setIface(runtime, 'sw1', port, { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      }
    },
    missions: [
      {
        title: 'Filtrer un poste avec une ACL',
        description: 'PC-01 ne doit plus joindre le serveur, mais PC-02 doit pouvoir le faire.',
        objective: 'ACL étendue 100 : deny PC-01 (192.168.10.10) vers SRV-01 (192.168.20.50), permit any, appliquée sur G0/0 en entrée',
        hint: 'R1 : access-list 100 deny ip host 192.168.10.10 host 192.168.20.50 → access-list 100 permit ip any any → interface g0/0 → ip access-group 100 in.',
        kind: 'lab',
        check: (ctx) =>
          ctx.configs.r1.acls.some(
            (rule) => rule.id === '100' && rule.action === 'deny',
          ) &&
          ctx.configs.r1.acls.some((rule) => rule.id === '100' && rule.action === 'permit') &&
          iface(ctx, 'r1', 'G0/0')?.aclIn === '100' &&
          !ctx.hostPing('pc1', '192.168.20.50') &&
          ctx.hostPing('pc2', '192.168.20.50'),
      },
      {
        title: 'Sécuriser un port d’accès',
        description: 'Le port Fa0/1 de SW-01 ne doit accepter qu’un seul appareil et se couper en cas de violation.',
        objective: 'Port security actif sur Fa0/1, maximum 1, violation shutdown',
        hint: 'interface fa0/1 → switchport port-security → switchport port-security maximum 1 → switchport port-security violation shutdown.',
        kind: 'lab',
        check: (ctx) => {
          const security = iface(ctx, 'sw1', 'Fa0/1')?.portSecurity
          return Boolean(
            security &&
              security.enabled &&
              security.maximum === 1 &&
              security.violation === 'shutdown',
          )
        },
      },
      {
        title: 'Activer SSH',
        description: 'Les administrateurs doivent se connecter en SSH avec un compte local.',
        objective: 'Nom de domaine, utilisateur admin, secret, clé RSA et VTY en SSH',
        hint: 'ip domain-name lab.local → username admin secret cisco → crypto key generate rsa (1024) → line vty 0 4 → transport input ssh → login local.',
        kind: 'lab',
        check: (ctx) => {
          const config = ctx.configs.r1
          return Boolean(
            config.domainName &&
              config.username === 'admin' &&
              config.enableSecret &&
              config.vtySsh,
          )
        },
      },
      quiz(
        'Comprendre AAA',
        'AAA couvre l’authentification, l’autorisation et la comptabilisation.',
        'Reconnaître le modèle AAA',
        'AAA signifie Authentication, Authorization, Accounting.',
        'Que signifie AAA ?',
        [
          { label: 'Authentication, Authorization, Accounting', explanation: 'Exact : c’est le modèle de contrôle d’accès.' },
          { label: 'Access, Alert, Audit', explanation: 'Ces termes ne composent pas AAA.' },
          { label: 'Address, Assignment, Availability', explanation: 'Ce n’est pas la définition de AAA.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'troubleshooting',
    domain: 'Dépannage',
    title: 'Réseau d’entreprise en panne',
    subtitle: 'Diagnostiquer et réparer un réseau à deux sites',
    difficulty: 'AVANCÉ',
    deviceIds: ['r1', 'r2', 'sw1', 'sw2', 'pc1', 'pc2'],
    positions: {
      r1: { x: 34, y: 26 },
      r2: { x: 66, y: 22 },
      sw1: { x: 30, y: 58 },
      sw2: { x: 62, y: 54 },
      pc1: { x: 12, y: 84 },
      pc2: { x: 86, y: 74 },
    },
    startPosition: { x: 7, y: 70 },
    initialLinks: [
      link('r1', 'G0/1', 'r2', 'G0/1'),
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('sw1', 'Fa0/1', 'pc1', 'Fa0'),
      link('sw1', 'Gi0/2', 'sw2', 'Gi0/2'),
      link('r2', 'G0/0', 'sw2', 'Gi0/1'),
      link('sw2', 'Fa0/1', 'pc2', 'Fa0'),
    ],
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.10.10', '192.168.10.1')
      setHost(runtime, 'pc2', '192.168.20.20', '192.168.20.1')
      // Routeurs : interfaces correctes, mais aucune route entre les deux sites.
      setIface(runtime, 'r1', 'G0/0', { ip: '192.168.10.1', mask: '255.255.255.0', adminUp: true })
      setIface(runtime, 'r1', 'G0/1', { ip: '10.0.1.1', mask: '255.255.255.0', adminUp: true })
      setIface(runtime, 'r2', 'G0/0', { ip: '192.168.20.1', mask: '255.255.255.0', adminUp: true })
      setIface(runtime, 'r2', 'G0/1', { ip: '10.0.1.2', mask: '255.255.255.0', adminUp: true })
      // Switches : VLAN corrects, mais le trunk de SW-01 n'autorise pas le VLAN 20.
      const sw1 = runtime.configs.sw1
      sw1.vlans = ['1', '10', '20']
      sw1.vlanNames = { '1': 'default', '10': 'BUREAU', '20': 'SERVEURS' }
      setIface(runtime, 'sw1', 'Gi0/1', { adminUp: true, switchportMode: 'access', accessVlan: '10' })
      setIface(runtime, 'sw1', 'Fa0/1', { adminUp: true, switchportMode: 'access', accessVlan: '10' })
      setIface(runtime, 'sw1', 'Gi0/2', {
        adminUp: true,
        switchportMode: 'trunk',
        allowedVlans: '10',
        nativeVlan: '1',
      })
      const sw2 = runtime.configs.sw2
      sw2.vlans = ['1', '10', '20']
      sw2.vlanNames = { '1': 'default', '10': 'BUREAU', '20': 'SERVEURS' }
      setIface(runtime, 'sw2', 'Gi0/2', {
        adminUp: true,
        switchportMode: 'trunk',
        allowedVlans: '10,20',
        nativeVlan: '1',
      })
      setIface(runtime, 'sw2', 'Gi0/1', { adminUp: true, switchportMode: 'access', accessVlan: '20' })
      setIface(runtime, 'sw2', 'Fa0/1', { adminUp: true, switchportMode: 'access', accessVlan: '20' })
    },
    missions: [
      quiz(
        'Diagnostiquer un trunk',
        'Un VLAN manque entre les deux switches.',
        'Choisir la commande de vérification du trunk',
        'Cette commande affiche l’encapsulation, l’état et les VLAN autorisés sur les trunks.',
        'Quelle commande affiche les VLAN autorisés sur un trunk ?',
        [
          { label: 'show interfaces trunk', explanation: 'Exact : elle affiche l’encapsulation et les VLAN autorisés.' },
          { label: 'show ip route', explanation: 'Cette commande affiche la table de routage, pas les trunks.' },
          { label: 'show version', explanation: 'Elle affiche la version IOS de l’équipement.' },
        ],
        0,
      ),
      {
        title: 'Réparer le trunk',
        description: 'Le VLAN 20 n’est pas transporté entre SW-01 et SW-02.',
        objective: 'Autoriser les VLAN 10 et 20 sur le trunk Gi0/2 de SW-01',
        hint: 'Sur SW-01 : show interfaces trunk, puis interface gi0/2 → switchport trunk allowed vlan 10,20. Vérifiez à nouveau.',
        kind: 'lab',
        check: (ctx) =>
          trunkOk(ctx, 'sw1', 'Gi0/2', ['10', '20']) && trunkOk(ctx, 'sw2', 'Gi0/2', ['10', '20']),
      },
      {
        title: 'Rétablir le routage',
        description: 'Les deux routeurs ne connaissent pas le réseau distant.',
        objective: 'PC-01 (192.168.10.10) doit joindre PC-02 (192.168.20.20)',
        hint: 'Sur R1 : show ip route. Ajoutez ip route 192.168.20.0 255.255.255.0 10.0.1.2. Sur R2 : ip route 192.168.10.0 255.255.255.0 10.0.1.1. Vous pouvez aussi utiliser OSPF.',
        kind: 'lab',
        check: (ctx) => ctx.hostPing('pc1', '192.168.20.20'),
      },
      {
        title: 'Vérifier la réparation',
        description: 'Contrôlez le résultat avec les commandes de diagnostic.',
        objective: 'Ping réussi et table de routage cohérente sur les deux routeurs',
        hint: 'show ip route sur R1 et R2, show interfaces trunk sur SW-01, puis ping 192.168.20.20 depuis PC-01.',
        kind: 'lab',
        check: (ctx) =>
          ctx.hostPing('pc1', '192.168.20.20') &&
          (ctx.configs.r1.routes.length > 0 || Boolean(ctx.configs.r1.ospf)) &&
          (ctx.configs.r2.routes.length > 0 || Boolean(ctx.configs.r2.ospf)),
      },
      quiz(
        'Longest prefix match',
        'La route la plus spécifique est prioritaire.',
        'Comprendre la sélection de route',
        'Comparez les masques : /28 est plus spécifique que /24.',
        'Entre 192.168.10.0/24 et 192.168.10.16/28, quelle route est choisie pour 192.168.10.20 ?',
        [
          { label: '192.168.10.16/28', explanation: 'Exact : /28 est la correspondance la plus longue.' },
          { label: '192.168.10.0/24', explanation: 'Elle est moins spécifique.' },
          { label: 'Aucune', explanation: 'Une route correspond bien à la destination.' },
        ],
        0,
      ),
    ],
  },
  {
    id: 'automation',
    domain: '6. Automatisation',
    title: 'API REST et JSON',
    subtitle: 'Interroger un contrôleur réseau',
    difficulty: 'INTERMÉDIAIRE',
    deviceIds: ['sw1', 'srv1', 'pc1'],
    positions: { sw1: { x: 44, y: 52 }, srv1: { x: 78, y: 32 }, pc1: { x: 18, y: 66 } },
    startPosition: { x: 7, y: 86 },
    initialLinks: [link('pc1', 'Fa0', 'sw1', 'Fa0/1'), link('srv1', 'Fa0', 'sw1', 'Fa0/2')],
    setup: (runtime) => {
      setHost(runtime, 'pc1', '192.168.1.10', '')
      setHost(runtime, 'srv1', '192.168.1.50', '')
      runtime.hosts.srv1.services = createServerServices()
      runtime.hosts.srv1.services.http.enabled = true
      for (const port of ['Fa0/1', 'Fa0/2']) {
        setIface(runtime, 'sw1', port, { adminUp: true, switchportMode: 'access', accessVlan: '1' })
      }
    },
    missions: [
      {
        title: 'Interroger l’API du contrôleur',
        description: 'Depuis PC-01, interrogez l’inventaire exposé par le contrôleur.',
        objective: 'Depuis la console de PC-01 : curl http://192.168.1.50/api/devices',
        hint: 'Cliquez sur PC-01, puis tapez curl http://192.168.1.50/api/devices. La réponse JSON liste les équipements du réseau.',
        kind: 'lab',
        check: (ctx) => Boolean(ctx.flags.apiQuery),
      },
      {
        title: 'Lire du JSON',
        description: 'La réponse de l’API est un document JSON.',
        objective: 'Identifier les composants d’un document JSON',
        hint: 'JSON utilise des paires clé/valeur, des objets entre accolades et des tableaux entre crochets.',
        kind: 'quiz',
        question: 'Dans {"devices":[{"hostname":"SW-01","ip":"192.168.1.2"}]}, que représente "devices" ?',
        answers: [
          { label: 'Un tableau d’objets', explanation: 'Exact : les crochets délimitent un tableau JSON.' },
          { label: 'Une adresse IP', explanation: 'L’adresse IP est la valeur de la clé "ip".' },
          { label: 'Un en-tête HTTP', explanation: 'Ce n’est pas un en-tête mais une clé JSON.' },
        ],
        correctAnswer: 0,
      },
      {
        title: 'Méthodes HTTP',
        description: 'Une API REST utilise les verbes HTTP pour lire ou modifier des ressources.',
        objective: 'Associer les méthodes CRUD aux verbes HTTP',
        hint: 'GET lit, POST crée, PUT/PATCH modifie, DELETE supprime.',
        kind: 'quiz',
        question: 'Quelle méthode HTTP permet de lire une ressource sans la modifier ?',
        answers: [
          { label: 'GET', explanation: 'Exact : GET lit une ressource.' },
          { label: 'DELETE', explanation: 'DELETE supprime une ressource.' },
          { label: 'POST', explanation: 'POST crée généralement une ressource.' },
        ],
        correctAnswer: 0,
      },
      {
        title: 'Outils d’automatisation',
        description: 'Les outils de gestion de configuration appliquent des états de manière centralisée.',
        objective: 'Reconnaître Ansible et son mode sans agent',
        hint: 'Ansible se connecte en SSH et ne nécessite pas d’agent sur les équipements.',
        kind: 'quiz',
        question: 'Quel outil d’automatisation est sans agent et utilise SSH ?',
        answers: [
          { label: 'Ansible', explanation: 'Exact : Ansible est agentless et s’appuie sur SSH.' },
          { label: 'Puppet', explanation: 'Puppet utilise généralement un agent.' },
          { label: 'Chef', explanation: 'Chef utilise généralement un agent.' },
        ],
        correctAnswer: 0,
      },
    ],
  },
  // -------------------------------------------------------------------------
  // Exercices d'intégration : plusieurs équipements, plusieurs services.
  // -------------------------------------------------------------------------
  {
    id: 'campus',
    domain: 'Intégration · Campus',
    title: 'Campus d’entreprise complet',
    subtitle: 'Trois VLAN, services IP, NAT et sécurité sur dix équipements',
    difficulty: 'AVANCÉ',
    deviceIds: ['r1', 'sw1', 'sw2', 'sw3', 'pc1', 'pc2', 'pc3', 'pc4', 'srv1', 'web1'],
    positions: {
      r1: { x: 32, y: 18 },
      web1: { x: 52, y: 18 },
      sw1: { x: 32, y: 40 },
      sw2: { x: 52, y: 40 },
      sw3: { x: 72, y: 40 },
      pc1: { x: 32, y: 62 },
      srv1: { x: 52, y: 62 },
      pc2: { x: 72, y: 62 },
      pc3: { x: 52, y: 84 },
      pc4: { x: 72, y: 84 },
    },
    startPosition: { x: 7, y: 62 },
    initialLinks: [
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('r1', 'G0/1', 'web1', 'Fa0'),
      link('sw1', 'Gi0/2', 'sw2', 'Gi0/1'),
      link('sw1', 'Gi0/3', 'sw3', 'Gi0/1'),
      link('sw2', 'Fa0/1', 'pc1', 'Fa0'),
      link('sw2', 'Fa0/2', 'pc2', 'Fa0'),
      link('sw2', 'Fa0/3', 'srv1', 'Fa0'),
      link('sw3', 'Fa0/1', 'pc3', 'Fa0'),
      link('sw3', 'Fa0/2', 'pc4', 'Fa0'),
    ],
    missions: [
      {
        title: 'Créer les trois VLAN',
        description:
          'Le campus sépare les bureaux, les serveurs et les invités. Créez les VLAN 10 (BUREAU), 20 (SERVEURS) et 30 (INVITES) sur les trois commutateurs.',
        objective:
          'VLAN 10, 20 et 30 nommés BUREAU, SERVEURS et INVITES sur SW-01, SW-02 et SW-03',
        hint:
          'Sur chaque commutateur : conf t → vlan 10 → name BUREAU → exit → vlan 20 → name SERVEURS → exit → vlan 30 → name INVITES → exit. Vérifiez avec show vlan brief.',
        kind: 'lab',
        check: (ctx) =>
          ['sw1', 'sw2', 'sw3'].every(
            (device) =>
              hasVlans(ctx, device, ['10', '20', '30']) &&
              vlanNamed(ctx, device, '10', 'BUREAU') &&
              vlanNamed(ctx, device, '20', 'SERVEURS') &&
              vlanNamed(ctx, device, '30', 'INVITES'),
          ),
      },
      {
        title: 'Configurer les trunks',
        description:
          'SW-01 centralise les liens vers R1, SW-02 et SW-03. Configurez tous ces liens en trunk 802.1Q pour transporter les trois VLAN.',
        objective:
          'Gi0/1, Gi0/2 et Gi0/3 de SW-01 en trunk (VLAN 10,20,30), Gi0/1 de SW-02 et SW-03 en trunk',
        hint:
          'SW-01 : interface gi0/1 → switchport mode trunk → switchport trunk allowed vlan 10,20,30 → no shutdown. Répétez sur gi0/2 et gi0/3, puis sur gi0/1 de SW-02 et SW-03. Contrôlez avec show interfaces trunk.',
        kind: 'lab',
        check: (ctx) =>
          trunkOk(ctx, 'sw1', 'Gi0/1', ['10', '20', '30']) &&
          trunkOk(ctx, 'sw1', 'Gi0/2', ['10', '20', '30']) &&
          trunkOk(ctx, 'sw1', 'Gi0/3', ['10', '20', '30']) &&
          trunkOk(ctx, 'sw2', 'Gi0/1', ['10', '20', '30']) &&
          trunkOk(ctx, 'sw3', 'Gi0/1', ['10', '20', '30']),
      },
      {
        title: 'Affecter les ports d’accès',
        description:
          'PC-01 et PC-02 appartiennent aux bureaux, SRV-01 aux serveurs, PC-03 et PC-04 aux invités. Placez chaque port dans le bon VLAN.',
        objective:
          'SW-02 : Fa0/1 et Fa0/2 en VLAN 10, Fa0/3 en VLAN 20 — SW-03 : Fa0/1 et Fa0/2 en VLAN 30',
        hint:
          'SW-02 : interface fa0/1 → switchport mode access → switchport access vlan 10 → no shutdown (idem fa0/2), puis fa0/3 en VLAN 20. SW-03 : fa0/1 et fa0/2 en VLAN 30. Vérifiez avec show vlan brief.',
        kind: 'lab',
        check: (ctx) =>
          accessOk(ctx, 'sw2', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/2', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/3', '20') &&
          accessOk(ctx, 'sw3', 'Fa0/1', '30') &&
          accessOk(ctx, 'sw3', 'Fa0/2', '30'),
      },
      {
        title: 'Router-on-a-stick',
        description:
          'R1 doit être la passerelle des trois VLAN sur son unique lien vers SW-01. Créez les sous-interfaces 802.1Q.',
        objective:
          'G0/0.10 = 192.168.10.1/24, G0/0.20 = 192.168.20.1/24 et G0/0.30 = 192.168.30.1/24 avec encapsulation dot1Q',
        hint:
          'R1 : interface g0/0.10 → encapsulation dot1q 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown. Idem pour g0/0.20 (VLAN 20) et g0/0.30 (VLAN 30).',
        kind: 'lab',
        check: (ctx) =>
          subinterfaceOk(ctx, 'r1', 'G0/0.10', '10', '192.168.10.1') &&
          subinterfaceOk(ctx, 'r1', 'G0/0.20', '20', '192.168.20.1') &&
          subinterfaceOk(ctx, 'r1', 'G0/0.30', '30', '192.168.30.1'),
      },
      {
        title: 'Distribuer les adresses en DHCP',
        description:
          'R1 doit fournir automatiquement une adresse aux quatre postes. Les serveurs DNS du campus se trouvent à l’adresse 192.168.20.10.',
        objective:
          'Pools DHCP BUREAU (192.168.10.0/24) et INVITES (192.168.30.0/24), DNS 192.168.20.10, PC-01 à PC-04 configurés en DHCP',
        hint:
          'R1 : ip dhcp pool BUREAU → network 192.168.10.0 255.255.255.0 → default-router 192.168.10.1 → dns-server 192.168.20.10 → exit. Créez INVITES avec 192.168.30.0 et la passerelle 192.168.30.1. Cliquez ensuite sur chaque poste puis sur « Obtenir une adresse via DHCP ».',
        kind: 'lab',
        check: (ctx) =>
          dhcpPoolOk(ctx, 'r1', '192.168.10.0', '192.168.10.1', '192.168.20.10') &&
          dhcpPoolOk(ctx, 'r1', '192.168.30.0', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc1', '192.168.10', '192.168.10.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc2', '192.168.10', '192.168.10.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc3', '192.168.30', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc4', '192.168.30', '192.168.30.1', '192.168.20.10'),
      },
      {
        title: 'Configurer le serveur interne',
        description:
          'SRV-01 héberge le DNS et le site intranet. Donnez-lui son adresse et activez ses services.',
        objective:
          'SRV-01 = 192.168.20.10/24, passerelle 192.168.20.1, DNS actif avec intranet.lab → 192.168.20.10, HTTP actif',
        hint:
          'Cliquez sur SRV-01 : adresse 192.168.20.10, masque 255.255.255.0, passerelle 192.168.20.1, DNS 192.168.20.10. Activez le service DNS avec l’enregistrement intranet.lab → 192.168.20.10, puis le service HTTP.',
        kind: 'lab',
        check: (ctx) =>
          serverAddressOk(ctx, 'srv1', '192.168.20.10', '192.168.20.1', '192.168.20.10') &&
          dnsRecordOk(ctx, 'srv1', 'intranet.lab', '192.168.20.10') &&
          httpOk(ctx, 'srv1'),
      },
      {
        title: 'Vérifier le routage inter-VLAN',
        description:
          'Les bureaux doivent joindre les serveurs, et les invités doivent pouvoir joindre les bureaux.',
        objective:
          'PC-01 joint SRV-01 (192.168.20.10) et PC-02 joint PC-03',
        hint:
          'Depuis la console de PC-01 : ping 192.168.20.10, puis nslookup intranet.lab. Depuis PC-02 : ping <adresse de PC-03>. Vérifiez les sous-interfaces de R1 et les VLAN des ports si le ping échoue.',
        kind: 'lab',
        check: (ctx) => {
          const target = ctx.hosts.pc3?.ip
          return Boolean(
            target && ctx.hostPing('pc1', '192.168.20.10') && ctx.hostPing('pc2', target),
          )
        },
      },
      {
        title: 'Publier le serveur web avec NAT',
        description:
          'WEB-PUB est sur le réseau public 203.0.113.0/24. Les postes des VLAN 10 et 30 doivent le joindre à travers une seule adresse IPv4.',
        objective:
          'WEB-PUB = 203.0.113.10/24 (passerelle 203.0.113.1, HTTP actif), NAT avec surcharge sur R1 pour 192.168.10.0 et 192.168.30.0',
        hint:
          'Cliquez sur WEB-PUB : 203.0.113.10, masque 255.255.255.0, passerelle 203.0.113.1, activez HTTP. Sur R1 : access-list 1 permit 192.168.10.0 0.0.0.255 → access-list 1 permit 192.168.30.0 0.0.0.255. Puis ip nat inside sur g0/0.10, g0/0.20 et g0/0.30, ip nat outside sur g0/1, et ip nat inside source list 1 interface g0/1 overload.',
        kind: 'lab',
        check: (ctx) =>
          hostIpOk(ctx, 'web1', '203.0.113.10', '203.0.113.1') &&
          httpOk(ctx, 'web1') &&
          natOverloadOk(
            ctx,
            'r1',
            ['G0/0.10', 'G0/0.20', 'G0/0.30'],
            'G0/1',
            '1',
            ['192.168.10.0', '192.168.30.0'],
          ) &&
          ctx.hostPing('pc1', '203.0.113.10') &&
          ctx.hostPing('pc3', '203.0.113.10'),
      },
      {
        title: 'Sécuriser l’infrastructure',
        description:
          'Les administrateurs doivent se connecter en SSH sur R1 et le port de PC-01 doit couper la connexion en cas de violation.',
        objective:
          'SSH actif sur R1 (admin, secret, domaine, VTY) et port-security sur SW-02 Fa0/1 (maximum 1, violation shutdown)',
        hint:
          'R1 : ip domain-name lab.local → username admin secret cisco → enable secret class → crypto key generate rsa → line vty 0 4 → transport input ssh. SW-02 : interface fa0/1 → switchport port-security → switchport port-security maximum 1 → switchport port-security violation shutdown.',
        kind: 'lab',
        check: (ctx) => sshOk(ctx, 'r1') && portSecurityOk(ctx, 'sw2', 'Fa0/1', 1),
      },
      quiz(
        'NAT avec surcharge',
        'Le NAT avec surcharge partage une adresse publique entre plusieurs postes.',
        'Identifier la commande de PAT',
        'La surcharge est activée par le mot-clé « overload » sur la traduction dynamique.',
        'Quelle commande active le NAT avec surcharge sur R1 ?',
        [
          {
            label: 'ip nat inside source list 1 interface g0/1 overload',
            explanation: 'Exact : la liste 1 sélectionne les postes et overload active le PAT.',
          },
          {
            label: 'ip route 0.0.0.0 0.0.0.0 203.0.113.1',
            explanation: 'Cette commande crée une route par défaut, pas une traduction.',
          },
          {
            label: 'ip nat outside',
            explanation: 'Elle désigne seulement l’interface publique, sans activer la surcharge.',
          },
        ],
        0,
      ),
    ],
  },
  {
    id: 'multisite',
    domain: 'Intégration · Multi-sites',
    title: 'Interconnexion de deux sites',
    subtitle: 'Deux LAN routés, un WAN et OSPF sur dix équipements',
    difficulty: 'AVANCÉ',
    deviceIds: ['r1', 'r2', 'sw1', 'sw2', 'pc1', 'pc2', 'pc3', 'pc4', 'srv1', 'srv2'],
    positions: {
      r1: { x: 32, y: 18 },
      r2: { x: 52, y: 18 },
      sw1: { x: 32, y: 40 },
      sw2: { x: 52, y: 40 },
      srv2: { x: 72, y: 40 },
      srv1: { x: 32, y: 62 },
      pc1: { x: 52, y: 62 },
      pc2: { x: 72, y: 62 },
      pc3: { x: 32, y: 84 },
      pc4: { x: 52, y: 84 },
    },
    startPosition: { x: 7, y: 62 },
    initialLinks: [
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('sw1', 'Fa0/1', 'pc1', 'Fa0'),
      link('sw1', 'Fa0/2', 'pc2', 'Fa0'),
      link('sw1', 'Fa0/3', 'srv1', 'Fa0'),
      link('r2', 'G0/0', 'sw2', 'Gi0/1'),
      link('sw2', 'Fa0/1', 'pc3', 'Fa0'),
      link('sw2', 'Fa0/2', 'pc4', 'Fa0'),
      link('sw2', 'Fa0/3', 'srv2', 'Fa0'),
      link('r1', 'G0/1', 'r2', 'G0/1'),
    ],
    missions: [
      {
        title: 'Configurer le LAN du siège',
        description:
          'Le site principal utilise les VLAN 10 (BUREAU) et 20 (SERVEURS). Préparez SW-01 et son lien vers R1.',
        objective:
          'SW-01 : VLAN 10/20 nommés, Fa0/1 et Fa0/2 en VLAN 10, Fa0/3 en VLAN 20, Gi0/1 en trunk',
        hint:
          'SW-01 : vlan 10 → name BUREAU → vlan 20 → name SERVEURS. Puis fa0/1 et fa0/2 en access VLAN 10, fa0/3 en access VLAN 20, et gi0/1 en trunk avec switchport trunk allowed vlan 10,20. Pensez à no shutdown.',
        kind: 'lab',
        check: (ctx) =>
          hasVlans(ctx, 'sw1', ['10', '20']) &&
          vlanNamed(ctx, 'sw1', '10', 'BUREAU') &&
          vlanNamed(ctx, 'sw1', '20', 'SERVEURS') &&
          accessOk(ctx, 'sw1', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw1', 'Fa0/2', '10') &&
          accessOk(ctx, 'sw1', 'Fa0/3', '20') &&
          trunkOk(ctx, 'sw1', 'Gi0/1', ['10', '20']),
      },
      {
        title: 'Configurer le LAN de l’agence',
        description:
          'L’agence utilise le même découpage VLAN. Préparez SW-02 et son lien vers R2.',
        objective:
          'SW-02 : VLAN 10/20 nommés, Fa0/1 et Fa0/2 en VLAN 10, Fa0/3 en VLAN 20, Gi0/1 en trunk',
        hint:
          'Répétez la configuration de SW-01 sur SW-02 : VLAN 10/20, ports d’accès et trunk gi0/1 autorisant 10,20.',
        kind: 'lab',
        check: (ctx) =>
          hasVlans(ctx, 'sw2', ['10', '20']) &&
          vlanNamed(ctx, 'sw2', '10', 'BUREAU') &&
          vlanNamed(ctx, 'sw2', '20', 'SERVEURS') &&
          accessOk(ctx, 'sw2', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/2', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/3', '20') &&
          trunkOk(ctx, 'sw2', 'Gi0/1', ['10', '20']),
      },
      {
        title: 'Router-on-a-stick au siège',
        description:
          'R1 doit router les deux VLAN du siège. Le réseau des bureaux est 192.168.10.0/24, celui des serveurs 192.168.20.0/24.',
        objective:
          'G0/0.10 = 192.168.10.1/24 (dot1Q 10) et G0/0.20 = 192.168.20.1/24 (dot1Q 20)',
        hint:
          'R1 : interface g0/0.10 → encapsulation dot1q 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown. Idem pour g0/0.20 avec 192.168.20.1.',
        kind: 'lab',
        check: (ctx) =>
          subinterfaceOk(ctx, 'r1', 'G0/0.10', '10', '192.168.10.1') &&
          subinterfaceOk(ctx, 'r1', 'G0/0.20', '20', '192.168.20.1'),
      },
      {
        title: 'Router-on-a-stick à l’agence',
        description:
          'R2 doit router les VLAN de l’agence : bureaux 192.168.30.0/24 et serveurs 192.168.40.0/24.',
        objective:
          'G0/0.10 = 192.168.30.1/24 (dot1Q 10) et G0/0.20 = 192.168.40.1/24 (dot1Q 20)',
        hint:
          'R2 : interface g0/0.10 → encapsulation dot1q 10 → ip address 192.168.30.1 255.255.255.0 → no shutdown. Idem pour g0/0.20 avec 192.168.40.1.',
        kind: 'lab',
        check: (ctx) =>
          subinterfaceOk(ctx, 'r2', 'G0/0.10', '10', '192.168.30.1') &&
          subinterfaceOk(ctx, 'r2', 'G0/0.20', '20', '192.168.40.1'),
      },
      {
        title: 'Relier les deux sites',
        description:
          'Le WAN entre R1 et R2 utilise le réseau 10.10.10.0/30. Adressez et activez les deux interfaces.',
        objective:
          'R1 G0/1 = 10.10.10.1/30 et R2 G0/1 = 10.10.10.2/30, interfaces actives',
        hint:
          'R1 : interface g0/1 → ip address 10.10.10.1 255.255.255.252 → no shutdown. R2 : interface g0/1 → ip address 10.10.10.2 255.255.255.252 → no shutdown.',
        kind: 'lab',
        check: (ctx) =>
          hasIp(ctx, 'r1', 'G0/1', '10.10.10.1', '255.255.255.252') &&
          hasIp(ctx, 'r2', 'G0/1', '10.10.10.2', '255.255.255.252'),
      },
      {
        title: 'Distribuer les adresses DHCP',
        description:
          'Chaque site doit distribuer automatiquement ses adresses aux postes des bureaux. Le DNS commun est 192.168.20.10.',
        objective:
          'Pool 192.168.10.0/24 sur R1 et pool 192.168.30.0/24 sur R2, DNS 192.168.20.10, PC-01 à PC-04 en DHCP',
        hint:
          'R1 : ip dhcp pool SIEGE → network 192.168.10.0 255.255.255.0 → default-router 192.168.10.1 → dns-server 192.168.20.10. R2 : ip dhcp pool AGENCE → network 192.168.30.0 255.255.255.0 → default-router 192.168.30.1 → dns-server 192.168.20.10. Cliquez ensuite sur chaque poste puis sur « Obtenir une adresse via DHCP ».',
        kind: 'lab',
        check: (ctx) =>
          dhcpPoolOk(ctx, 'r1', '192.168.10.0', '192.168.10.1', '192.168.20.10') &&
          dhcpPoolOk(ctx, 'r2', '192.168.30.0', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc1', '192.168.10', '192.168.10.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc2', '192.168.10', '192.168.10.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc3', '192.168.30', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc4', '192.168.30', '192.168.30.1', '192.168.20.10'),
      },
      {
        title: 'Activer OSPF',
        description:
          'Les deux routeurs doivent échanger leurs réseaux avec OSPF en aire unique. Ajoutez tous les réseaux locaux et le WAN.',
        objective:
          'OSPF 1 en area 0 sur R1 et R2 avec les réseaux des LAN et du WAN, PC-01 joint PC-03',
        hint:
          'R1 : router ospf 1 → network 192.168.10.0 0.0.0.255 area 0 → network 192.168.20.0 0.0.0.255 area 0 → network 10.10.10.0 0.0.0.3 area 0. R2 : mêmes commandes avec 192.168.30.0, 192.168.40.0 et 10.10.10.0. Vérifiez avec show ip ospf neighbor.',
        kind: 'lab',
        check: (ctx) => {
          const target = ctx.hosts.pc3?.ip
          return Boolean(
            ctx.configs.r1.ospf &&
              ctx.configs.r2.ospf &&
              ctx.configs.r1.ospf.networks.length >= 2 &&
              ctx.configs.r2.ospf.networks.length >= 2 &&
              target &&
              ctx.hostPing('pc1', target),
          )
        },
      },
      {
        title: 'Configurer DNS et serveurs',
        description:
          'SRV-01 (siège) héberge le DNS et le site intranet ; SRV-02 (agence) héberge un site web local. Le nom srv2.lab doit résoudre l’adresse de SRV-02.',
        objective:
          'SRV-01 = 192.168.20.10 avec DNS (srv2.lab → 192.168.40.10) et HTTP ; SRV-02 = 192.168.40.10 avec HTTP',
        hint:
          'Cliquez sur SRV-01 : 192.168.20.10, passerelle 192.168.20.1, DNS 192.168.20.10, activez DNS et HTTP, ajoutez l’enregistrement srv2.lab → 192.168.40.10. Cliquez sur SRV-02 : 192.168.40.10, passerelle 192.168.40.1, DNS 192.168.20.10, activez HTTP.',
        kind: 'lab',
        check: (ctx) =>
          serverAddressOk(ctx, 'srv1', '192.168.20.10', '192.168.20.1', '192.168.20.10') &&
          dnsRecordOk(ctx, 'srv1', 'srv2.lab', '192.168.40.10') &&
          httpOk(ctx, 'srv1') &&
          serverAddressOk(ctx, 'srv2', '192.168.40.10', '192.168.40.1', '192.168.20.10') &&
          httpOk(ctx, 'srv2'),
      },
      {
        title: 'Sécuriser les équipements',
        description:
          'Activez SSH sur les deux routeurs et protégez le premier port d’accès de chaque site.',
        objective:
          'SSH actif sur R1 et R2, port-security sur Fa0/1 de SW-01 et SW-02 (maximum 1, shutdown)',
        hint:
          'Sur chaque routeur : ip domain-name lab.local → username admin secret cisco → enable secret class → crypto key generate rsa → line vty 0 4 → transport input ssh. Sur chaque commutateur : interface fa0/1 → switchport port-security → maximum 1 → violation shutdown.',
        kind: 'lab',
        check: (ctx) =>
          sshOk(ctx, 'r1') &&
          sshOk(ctx, 'r2') &&
          portSecurityOk(ctx, 'sw1', 'Fa0/1', 1) &&
          portSecurityOk(ctx, 'sw2', 'Fa0/1', 1),
      },
      quiz(
        'Famille de protocoles',
        'OSPF calcule les routes à partir d’une carte complète du réseau.',
        'Classer OSPF',
        'OSPF échange des états de liens et utilise l’algorithme de Dijkstra.',
        'Quelle famille de protocoles de routage décrit OSPF ?',
        [
          {
            label: 'Protocole à état de liens (link-state)',
            explanation: 'Exact : chaque routeur connaît la topologie complète de son aire.',
          },
          {
            label: 'Protocole vectoriel à distance',
            explanation: 'C’est le fonctionnement de RIP, pas d’OSPF.',
          },
          {
            label: 'Protocole de commutation de niveau 2',
            explanation: 'OSPF est un protocole de routage de niveau 3.',
          },
        ],
        0,
      ),
    ],
  },
  {
    id: 'exam',
    domain: 'Examen final',
    title: 'Examen final CCNA',
    subtitle: 'Siège, agence et accès Internet sur douze équipements',
    difficulty: 'EXPERT',
    deviceIds: ['r1', 'r2', 'r3', 'sw1', 'sw2', 'sw3', 'pc1', 'pc2', 'pc3', 'pc4', 'srv1', 'web1'],
    positions: {
      r2: { x: 32, y: 18 },
      r1: { x: 52, y: 18 },
      r3: { x: 72, y: 18 },
      sw2: { x: 32, y: 40 },
      sw1: { x: 52, y: 40 },
      sw3: { x: 72, y: 40 },
      srv1: { x: 32, y: 62 },
      pc1: { x: 52, y: 62 },
      web1: { x: 72, y: 62 },
      pc2: { x: 32, y: 84 },
      pc3: { x: 52, y: 84 },
      pc4: { x: 72, y: 84 },
    },
    startPosition: { x: 7, y: 62 },
    initialLinks: [
      link('r1', 'G0/0', 'sw1', 'Gi0/1'),
      link('sw1', 'Gi0/2', 'sw2', 'Gi0/1'),
      link('sw2', 'Fa0/1', 'pc1', 'Fa0'),
      link('sw2', 'Fa0/2', 'pc2', 'Fa0'),
      link('sw2', 'Fa0/3', 'srv1', 'Fa0'),
      link('r2', 'G0/0', 'sw3', 'Gi0/1'),
      link('sw3', 'Fa0/1', 'pc3', 'Fa0'),
      link('sw3', 'Fa0/2', 'pc4', 'Fa0'),
      link('r1', 'G0/2', 'r2', 'G0/2'),
      link('r1', 'G0/1', 'r3', 'G0/0'),
      link('r3', 'G0/1', 'web1', 'Fa0'),
    ],
    missions: [
      {
        title: 'Construire le LAN du siège',
        description:
          'Le siège utilise les VLAN 10 (BUREAU) et 20 (SERVEURS) sur deux commutateurs. Préparez les VLAN, les ports d’accès et les trunks.',
        objective:
          'SW-01 et SW-02 : VLAN 10/20 ; SW-02 Fa0/1 et Fa0/2 en VLAN 10, Fa0/3 en VLAN 20 ; trunks Gi0/1 de SW-01 et SW-02 et Gi0/2 de SW-01',
        hint:
          'Créez vlan 10 (BUREAU) et vlan 20 (SERVEURS) sur SW-01 et SW-02. Placez fa0/1 et fa0/2 de SW-02 en VLAN 10 et fa0/3 en VLAN 20. Configurez gi0/1 de SW-01, gi0/2 de SW-01 et gi0/1 de SW-02 en trunk avec switchport trunk allowed vlan 10,20.',
        kind: 'lab',
        check: (ctx) =>
          ['sw1', 'sw2'].every(
            (device) =>
              hasVlans(ctx, device, ['10', '20']) &&
              vlanNamed(ctx, device, '10', 'BUREAU') &&
              vlanNamed(ctx, device, '20', 'SERVEURS'),
          ) &&
          accessOk(ctx, 'sw2', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/2', '10') &&
          accessOk(ctx, 'sw2', 'Fa0/3', '20') &&
          trunkOk(ctx, 'sw1', 'Gi0/1', ['10', '20']) &&
          trunkOk(ctx, 'sw1', 'Gi0/2', ['10', '20']) &&
          trunkOk(ctx, 'sw2', 'Gi0/1', ['10', '20']),
      },
      {
        title: 'Router le siège',
        description:
          'R1 doit être la passerelle des VLAN du siège : 192.168.10.0/24 pour les bureaux et 192.168.20.0/24 pour les serveurs.',
        objective:
          'G0/0.10 = 192.168.10.1/24 (dot1Q 10) et G0/0.20 = 192.168.20.1/24 (dot1Q 20)',
        hint:
          'R1 : interface g0/0.10 → encapsulation dot1q 10 → ip address 192.168.10.1 255.255.255.0 → no shutdown. Idem pour g0/0.20 avec 192.168.20.1.',
        kind: 'lab',
        check: (ctx) =>
          subinterfaceOk(ctx, 'r1', 'G0/0.10', '10', '192.168.10.1') &&
          subinterfaceOk(ctx, 'r1', 'G0/0.20', '20', '192.168.20.1'),
      },
      {
        title: 'Construire le LAN de l’agence',
        description:
          'L’agence utilise un seul VLAN de bureaux (VLAN 10). Préparez SW-03, y compris son lien vers R2.',
        objective:
          'SW-03 : VLAN 10 (BUREAU), Fa0/1 et Fa0/2 en VLAN 10, Gi0/1 en mode access VLAN 10',
        hint:
          'SW-03 : vlan 10 → name BUREAU → exit. Puis interface fa0/1 et fa0/2 → switchport mode access → switchport access vlan 10 → no shutdown. Pour gi0/1, même chose : c’est le lien vers l’interface G0/0 de R2, qui doit être dans le VLAN 10.',
        kind: 'lab',
        check: (ctx) =>
          hasVlans(ctx, 'sw3', ['10']) &&
          vlanNamed(ctx, 'sw3', '10', 'BUREAU') &&
          accessOk(ctx, 'sw3', 'Fa0/1', '10') &&
          accessOk(ctx, 'sw3', 'Fa0/2', '10') &&
          accessOk(ctx, 'sw3', 'Gi0/1', '10'),
      },
      {
        title: 'Router l’agence',
        description:
          'R2 est la passerelle du réseau 192.168.30.0/24 de l’agence.',
        objective: 'G0/0 = 192.168.30.1/24, interface active',
        hint: 'R2 : interface g0/0 → ip address 192.168.30.1 255.255.255.0 → no shutdown.',
        kind: 'lab',
        check: (ctx) => hasIp(ctx, 'r2', 'G0/0', '192.168.30.1', '255.255.255.0'),
      },
      {
        title: 'Adresser les WAN et l’accès Internet',
        description:
          'R1 relie R2 et le routeur de bordure R3. R3 donne accès au serveur public WEB-PUB.',
        objective:
          'R1 G0/2 = 10.10.10.1/30, R2 G0/2 = 10.10.10.2/30, R1 G0/1 = 10.10.20.1/30, R3 G0/0 = 10.10.20.2/30, R3 G0/1 = 203.0.113.1/24, WEB-PUB = 203.0.113.10/24 avec HTTP',
        hint:
          'Adressez R1 G0/2 en 10.10.10.1 255.255.255.252, R2 G0/2 en 10.10.10.2 255.255.255.252, R1 G0/1 en 10.10.20.1 255.255.255.252, R3 G0/0 en 10.10.20.2 255.255.255.252 et R3 G0/1 en 203.0.113.1 255.255.255.0. Configurez WEB-PUB en 203.0.113.10, passerelle 203.0.113.1, et activez HTTP. N’oubliez aucun no shutdown.',
        kind: 'lab',
        check: (ctx) =>
          hasIp(ctx, 'r1', 'G0/2', '10.10.10.1', '255.255.255.252') &&
          hasIp(ctx, 'r2', 'G0/2', '10.10.10.2', '255.255.255.252') &&
          hasIp(ctx, 'r1', 'G0/1', '10.10.20.1', '255.255.255.252') &&
          hasIp(ctx, 'r3', 'G0/0', '10.10.20.2', '255.255.255.252') &&
          hasIp(ctx, 'r3', 'G0/1', '203.0.113.1', '255.255.255.0') &&
          hostIpOk(ctx, 'web1', '203.0.113.10', '203.0.113.1') &&
          httpOk(ctx, 'web1'),
      },
      {
        title: 'DHCP au siège avec relais',
        description:
          'Le serveur DHCP du siège est SRV-01, situé dans le VLAN des serveurs. Les postes des bureaux doivent obtenir leur adresse par un relais DHCP sur R1.',
        objective:
          'SRV-01 = 192.168.20.10 avec DHCP (192.168.10.0/24, plage .100 à .150, passerelle 192.168.10.1, DNS 192.168.20.10), relais 192.168.20.10 sur R1 G0/0.10, PC-01 et PC-02 en DHCP',
        hint:
          'Cliquez sur SRV-01 : adresse 192.168.20.10, passerelle 192.168.20.1, DNS 192.168.20.10. Activez le service DHCP et renseignez réseau 192.168.10.0, masque 255.255.255.0, début 192.168.10.100, fin 192.168.10.150, passerelle 192.168.10.1, DNS 192.168.20.10. Sur R1 : interface g0/0.10 → ip helper-address 192.168.20.10. Demandez ensuite une adresse depuis PC-01 et PC-02.',
        kind: 'lab',
        check: (ctx) =>
          serverAddressOk(ctx, 'srv1', '192.168.20.10', '192.168.20.1', '192.168.20.10') &&
          serverDhcpPoolOk(
            ctx,
            'srv1',
            '192.168.10.0',
            '192.168.10.100',
            '192.168.10.150',
            '192.168.10.1',
            '192.168.20.10',
          ) &&
          ctx.configs.r1.interfaces['G0/0.10']?.helperAddress === '192.168.20.10' &&
          dhcpHostOk(
            ctx,
            'pc1',
            '192.168.10',
            '192.168.10.1',
            '192.168.20.10',
            [100, 150],
          ) &&
          dhcpHostOk(
            ctx,
            'pc2',
            '192.168.10',
            '192.168.10.1',
            '192.168.20.10',
            [100, 150],
          ),
      },
      {
        title: 'DHCP à l’agence',
        description:
          'R2 distribue les adresses de l’agence. Le DNS reste le serveur du siège.',
        objective:
          'Pool 192.168.30.0/24 sur R2 (passerelle 192.168.30.1, DNS 192.168.20.10), PC-03 et PC-04 en DHCP',
        hint:
          'R2 : ip dhcp pool AGENCE → network 192.168.30.0 255.255.255.0 → default-router 192.168.30.1 → dns-server 192.168.20.10. Cliquez sur PC-03 et PC-04 puis sur « Obtenir une adresse via DHCP ».',
        kind: 'lab',
        check: (ctx) =>
          dhcpPoolOk(ctx, 'r2', '192.168.30.0', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc3', '192.168.30', '192.168.30.1', '192.168.20.10') &&
          dhcpHostOk(ctx, 'pc4', '192.168.30', '192.168.30.1', '192.168.20.10'),
      },
      {
        title: 'DNS et site intranet',
        description:
          'SRV-01 héberge le DNS et le site intranet du groupe. Terminez sa configuration.',
        objective:
          'DNS actif sur SRV-01 avec intranet.lab → 192.168.20.10, service HTTP actif',
        hint:
          'Cliquez sur SRV-01, activez le service DNS et créez l’enregistrement intranet.lab → 192.168.20.10, puis activez HTTP. Testez avec nslookup intranet.lab depuis un poste.',
        kind: 'lab',
        check: (ctx) =>
          dnsRecordOk(ctx, 'srv1', 'intranet.lab', '192.168.20.10') && httpOk(ctx, 'srv1'),
      },
      {
        title: 'Activer OSPF entre les sites',
        description:
          'Le siège et l’agence doivent échanger leurs réseaux avec OSPF. Le WAN commun est 10.10.10.0/30.',
        objective:
          'OSPF 1 area 0 sur R1 et R2 avec les LAN et le WAN, PC-01 joint PC-03 et PC-03 joint SRV-01',
        hint:
          'R1 : router ospf 1 → network 192.168.10.0 0.0.0.255 area 0 → network 192.168.20.0 0.0.0.255 area 0 → network 10.10.10.0 0.0.0.3 area 0. R2 : network 192.168.30.0 0.0.0.255 area 0 et network 10.10.10.0 0.0.0.3 area 0. Vérifiez avec show ip ospf neighbor et show ip route.',
        kind: 'lab',
        check: (ctx) => {
          const target = ctx.hosts.pc3?.ip
          return Boolean(
            ctx.configs.r1.ospf &&
              ctx.configs.r2.ospf &&
              ctx.configs.r1.ospf.networks.length >= 2 &&
              ctx.configs.r2.ospf.networks.length >= 2 &&
              target &&
              ctx.hostPing('pc1', target) &&
              ctx.hostPing('pc3', '192.168.20.10'),
          )
        },
      },
      {
        title: 'Accès Internet et NAT',
        description:
          'R1 et R2 ont besoin d’une route par défaut. R1 traduit les adresses privées du siège vers son interface publique.',
        objective:
          'Route par défaut R1 → 10.10.20.2, R2 → 10.10.10.1, NAT avec surcharge sur R1 (LAN du siège), PC-01 et PC-03 joignent 203.0.113.10',
        hint:
          'R1 : ip route 0.0.0.0 0.0.0.0 10.10.20.2. R2 : ip route 0.0.0.0 0.0.0.0 10.10.10.1. Sur R1 : access-list 1 permit 192.168.10.0 0.0.0.255 → access-list 1 permit 192.168.20.0 0.0.0.255, ip nat inside sur g0/0.10 et g0/0.20, ip nat outside sur g0/1, puis ip nat inside source list 1 interface g0/1 overload.',
        kind: 'lab',
        check: (ctx) =>
          routeOk(ctx, 'r1', '0.0.0.0', '0.0.0.0', '10.10.20.2') &&
          routeOk(ctx, 'r2', '0.0.0.0', '0.0.0.0', '10.10.10.1') &&
          natOverloadOk(
            ctx,
            'r1',
            ['G0/0.10', 'G0/0.20'],
            'G0/1',
            '1',
            ['192.168.10.0', '192.168.20.0'],
          ) &&
          ctx.hostPing('pc1', '203.0.113.10') &&
          ctx.hostPing('pc3', '203.0.113.10'),
      },
      {
        title: 'Sécuriser les équipements',
        description:
          'Le réseau est opérationnel. Verrouillez l’administration et les ports sensibles des deux sites.',
        objective:
          'SSH actif sur R1 et R2, port-security sur SW-02 Fa0/1 et SW-03 Fa0/1 (maximum 1, shutdown)',
        hint:
          'Sur R1 et R2 : ip domain-name lab.local → username admin secret cisco → enable secret class → crypto key generate rsa → line vty 0 4 → transport input ssh. Sur SW-02 Fa0/1 et SW-03 Fa0/1 : switchport port-security → maximum 1 → violation shutdown.',
        kind: 'lab',
        check: (ctx) =>
          sshOk(ctx, 'r1') &&
          sshOk(ctx, 'r2') &&
          portSecurityOk(ctx, 'sw2', 'Fa0/1', 1) &&
          portSecurityOk(ctx, 'sw3', 'Fa0/1', 1),
      },
      quiz(
        'Relais DHCP',
        'Un routeur peut transmettre les requêtes DHCP d’un VLAN vers un serveur situé ailleurs.',
        'Identifier la commande de relais DHCP',
        'La commande se place sur l’interface du routeur qui reçoit les requêtes du poste.',
        'Quelle commande active le relais DHCP sur une interface de routeur ?',
        [
          {
            label: 'ip helper-address 192.168.20.10',
            explanation: 'Exact : le routeur relaie les requêtes DHCP vers ce serveur.',
          },
          {
            label: 'ip nat inside',
            explanation: 'Cette commande active le NAT entrant, pas le relais DHCP.',
          },
          {
            label: 'ip route 0.0.0.0 0.0.0.0 192.168.20.10',
            explanation: 'Une route par défaut ne relaie pas les messages DHCP.',
          },
        ],
        0,
      ),
    ],
  },
]

export function createRuntime(lab: Lab): Runtime {
  const configs: Runtime['configs'] = {}
  const hosts: Runtime['hosts'] = {}
  const flags: Runtime['flags'] = {}
  for (const device of lab.deviceIds) {
    configs[device] = createDeviceConfig(device)
    if (isHostDevice(device)) {
      hosts[device] = createHostConfig()
      if (DEVICES[device].kind === 'server') {
        hosts[device].services = createServerServices()
      }
    }
  }
  const runtime: Runtime = {
    configs,
    hosts,
    links: (lab.initialLinks ?? []).map((item) => ({ ...item })),
    flags,
  }
  lab.setup?.(runtime)
  return runtime
}

export function missionContext(runtime: Runtime): MissionContext {
  return {
    ...runtime,
    ping: (from, target) => pingFrom(runtime, from, target),
    hostPing: (host, target) => hostPing(runtime, host, target),
  }
}
