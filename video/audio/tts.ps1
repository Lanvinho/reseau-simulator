Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoice('Microsoft Hortense Desktop')
$s.Rate = -2
$s.Volume = 100
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-01.wav')
$s.Speak('Bienvenue dans Netlab Academy, le simulateur d''ateliers réseau conçu pour préparer la certification Cisco C-C-N-A 200 301.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-02.wav')
$s.Speak('Fini les diaporamas : ici, vous incarnez un technicien dans une salle de simulation. Câblez routeurs, commutateurs, postes de travail et serveurs, puis activez chaque interface pour faire monter le réseau en production.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-03.wav')
$s.Speak('La console Cisco I-O-S est intégrée. Modes utilisateur, privilégié, configuration, autocomplétion, historique, et toutes les commandes show de l''examen. Chaque commande modifie réellement les équipements et la topologie.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-04.wav')
$s.Speak('Onze laboratoires indépendants couvrent tout le programme : fondamentaux, V-LAN et trunk, routage inter-VLAN, routage statique et O-S-P-F, services I-P, sécurité, dépannage, A-P-I REST, et un examen final de douze équipements.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-05.wav')
$s.Speak('Chaque atelier propose des missions guidées : objectifs, indices et vérification automatique. Votre progression et votre chrono sont sauvegardés pour reprendre exactement où vous en étiez.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-06.wav')
$s.Speak('Ping, D-H-C-P, D-N-S, N-A-T et P-A-T, A-C-L, S-S-H, jusqu''aux A-P-I REST en JSON : les services réseau répondent vraiment. Vous diagnostiquez comme sur du matériel.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-07.wav')
$s.Speak('L''application fonctionne entièrement en local, dans votre navigateur ou en version Electron. Aucun serveur, aucun compte : vos données restent sur votre machine.')
$s.SetOutputToWaveFile('D:\Projets\reseau simulator\video\audio\voice-08.wav')
$s.Speak('Netlab Academy. Préparez le C-C-N-A 200 301 en construisant le réseau, une mission à la fois.')
$s.Dispose()