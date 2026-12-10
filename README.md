# React + TypeScript + Vite

## Sauvegarde automatique sur GitHub

Quand le projet est ouvert dans VS Code, la tâche **GitHub auto-sync** démarre automatiquement. Après un enregistrement, elle crée un commit et l’envoie sur GitHub. Les fichiers générés, les dépendances et les fichiers courants contenant des secrets sont exclus par `.gitignore`.

À la première ouverture dans VS Code, autorise l’exécution automatique des tâches du dossier si VS Code le demande. Sur chaque PC, installe Git et GitHub CLI, puis configure l’accès et l’identité Git dans un terminal :

```sh
gh auth login --git-protocol https
gh auth setup-git
git config --global user.name "Ton nom"
git config --global user.email "ton-adresse@example.com"
```

Les erreurs de commit ou d’envoi sont affichées dans la sortie de la tâche; les commits déjà créés localement seront envoyés lors d’une prochaine tentative ou modification.

Le dépôt est public : tout fichier envoyé sur GitHub peut être consulté par tous.

## Sauvegarde de la progression du joueur

La progression (missions validées par laboratoire et chrono) est sauvegardée **localement dans le navigateur** via `localStorage`, sous la clé `netlab.progress.v1`. Elle est donc propre à chaque navigateur et à chaque appareil : elle ne suit pas le compte GitHub et n’est pas synchronisée entre plusieurs PC.

La sauvegarde est automatique à chaque mission validée et chaque seconde de chrono. Le bouton **Effacer la progression** (ou **Progression** en mode jeu) remet missions et chrono à zéro après confirmation. Vider les données du site dans le navigateur efface aussi cette sauvegarde.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## Parcours CCNA 200-301 dans le jeu

Le jeu est organisé en **labos indépendants**. Chaque labo charge sa propre topologie : le nombre d'équipements change selon la pratique (de 3 à 12 appareils) et la progression est mémorisée par labo. Le sélecteur « Laboratoire CCNA » permet de passer d'un domaine à l'autre.

| Domaine officiel | Poids | Labo | Équipements | Pratique |
|---|---|---|---|---|
| 1. Network Fundamentals | 20 % | Le local technique | 3 | Câblage, activation des interfaces, adressage IPv4, ping, `show ip interface brief` |
| 2. Network Access | 20 % | VLAN et trunk 802.1Q | 4 | Création de VLAN, ports access, trunk, VLAN natif, `show vlan brief`, `show interfaces trunk` |
| 2. Network Access | 20 % | Routage inter-VLAN | 4 | Sous-interfaces, `encapsulation dot1Q`, router-on-a-stick, ping inter-VLAN |
| 3. IP Connectivity | 25 % | Routage statique et OSPF | 5 | Routes statiques, routes par défaut, OSPF aire unique, `show ip route`, `show ip ospf neighbor` |
| 4. IP Services | 10 % | DHCP, DNS et serveurs | 6 | Pool DHCP IOS, serveur DHCP/DNS, baux, `ipconfig /renew`, `nslookup`, NAT/PAT et `show ip nat translations` |
| 5. Security Fundamentals | 15 % | ACL, port security et SSH | 5 | ACL standard/étendue, `ip access-group`, port-security, SSH (VTY, utilisateur local) |
| Dépannage | — | Réseau d'entreprise en panne | 6 | Diagnostic trunk/route/interfaces, `show interfaces trunk`, `show ip route`, réparation |
| 6. Automation and Programmability | 10 % | API REST et JSON | 3 | `curl http://…/api/devices`, lecture JSON, quiz REST/CRUD/Ansible |
| Intégration | — | Campus d’entreprise complet | 10 | Trois VLAN, trunks, router-on-a-stick, DHCP, DNS/HTTP, NAT/PAT, ACL, SSH, port-security |
| Intégration | — | Interconnexion de deux sites | 10 | Deux campus, WAN /30, OSPF aire unique, DHCP local, DNS et serveurs, SSH, port-security |
| Examen final | — | Examen final CCNA | 12 | Siège + agence + accès Internet, relais DHCP, OSPF, routes par défaut, NAT, services et sécurité |

### Commandes simulées

- **Modes** : utilisateur, privilégié, configuration, interface, VLAN, pool DHCP, OSPF, ligne VTY, `do …`
- **LAN** : `vlan`, `name`, `switchport mode access|trunk`, `switchport access vlan`, `switchport trunk allowed vlan`, `switchport trunk native vlan`, `switchport port-security`
- **Routage** : `ip address`, `ip route`, `ip default-gateway`, `router ospf`, `network … area`, `router-id`, `encapsulation dot1Q`
- **Services** : `ip dhcp pool`, `network`, `default-router`, `dns-server`, `ip dhcp excluded-address`, `ip helper-address`, `ip nat inside|outside`
- **Sécurité** : `access-list`, `ip access-group`, `username`, `enable secret`, `ip domain-name`, `line vty`, `transport input ssh`
- **Diagnostic** : `show running-config`, `show ip route`, `show ip ospf neighbor`, `show ip dhcp binding`, `show ip dhcp pool`, `show mac address-table`, `show port-security`, `show ip nat translations`, `show access-lists`, `ping`

### Sources du référentiel

- Cisco, *CCNA Exam v1.1 (200-301)* — liste officielle des objectifs : <https://learningcontent.cisco.com/documents/marketing/exam-topics/200-301-CCNA-v1.1.pdf>
- Cisco Learning Network, *CCNA Exam Topics* : <https://learningnetwork.cisco.com/s/ccna-exam-topics>
- PacketMentor, *CCNA v1.1 Topics Map* : <https://packetmentor.com/topics/ccna-v1/>
