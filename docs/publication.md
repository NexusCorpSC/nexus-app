# Publication et mises à jour

Publier une version (releases GitHub, Microsoft Store) et comment l'application se met à jour.

## Publier une release

`.github/workflows/release.yml` se déclenche sur les tags `v*`. **Il n'écrit pas
la release** : il y attache les deux installeurs. Les notes restent donc écrites
à la main, et la release doit exister — le workflow le vérifie avant de compiler
quoi que ce soit et s'arrête aussitôt s'il n'en trouve pas.

```bash
# aligner les trois fichiers de version, puis
git tag v0.2.0 && git push origin v0.2.0
# créer la release du tag (un brouillon suffit), puis relancer le run
```

Créer le brouillon **avant** de pousser le tag marche tout aussi bien et évite la
relance : un brouillon ne crée pas le tag côté GitHub, le `git push` déclenche
donc bien le workflow. À ne pas faire avec une release **publiée**, qui crée le
tag elle-même : le `git push origin v0.2.0` n'aurait alors plus rien à pousser et
le workflow ne partirait jamais.

Le workflow refuse aussi de builder si le tag ne correspond pas aux versions
déclarées dans `src-tauri/tauri.conf.json`, `package.json` et
`src-tauri/Cargo.toml` — les noms des installeurs venant de `tauri.conf.json`, un
tag `v0.2.0` publierait sinon un `Nexus App_0.3.0_x64-setup.exe`.

Relancer le workflow après un build raté remplace les fichiers déjà envoyés au
lieu d'échouer dessus.

Il refuse enfin de builder si `plugins.updater.pubkey` est vide, et exige les
secrets de signature : sans eux les installateurs partiraient sans `.sig`, donc
sans mise à jour possible depuis l'application (voir « Mises à jour »). Une fois
les installeurs attachés, le workflow publie le `latest.json` que liront les
versions déjà installées — **tant que la release reste un brouillon, personne ne
la voit passer**.

## Microsoft Store

Le Store reçoit un paquet **MSIX**, qu'il [signe lui-même](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements#code-signing-for-microsoft-store-submissions)
une fois certifié. Un `.exe` devrait, lui, être signé avec notre propre
certificat. Les installeurs des releases GitHub ne changent pas.

```bash
npm run tauri:build:store
```

La commande compile le binaire (`tauri build --no-bundle`), puis
`scripts/msix.ps1` l'empaquette avec les outils du SDK Windows, Tauri ne sachant
pas produire de MSIX. Le fichier à téléverser est
`src-tauri/target/release/bundle/msix/Nexus-App_<version>_x64.msix`. Il n'est
**pas signé** : Windows refuse donc de l'installer d'un double-clic. Pour
l'essayer sur son poste, activer le mode développeur de Windows puis :

```powershell
Add-AppxPackage -Register src-tauri\target\release\bundle\msix\layout\AppxManifest.xml
```

| Fichier de `src-tauri/msix` | Rôle |
| --- | --- |
| `identity.json`    | l'identité donnée par Partner Center |
| `AppxManifest.xml` | le modèle du manifeste : langues, capacités, version minimale de Windows |
| `assets/`          | les icônes, par taille et par échelle |
| `priconfig.xml`    | l'index de ces icônes |

### Identité

Partner Center attribue l'identité du paquet et refuse tout autre valeur. Elle
se lit sur la page du produit, **Product management › Product identity**, et se
recopie telle quelle dans `identity.json` (rien n'y est secret) :

| Partner Center | `identity.json` |
| --- | --- |
| Package/Identity/Name | `name` |
| Package/Identity/Publisher (`CN=…`) | `publisher` |
| Package/Properties/PublisherDisplayName | `publisherDisplayName` |
| le nom réservé | `displayName` |

Tant que `provisional` vaut `true`, le paquet se construit et se teste, mais la
CI ne l'attache pas aux releases. Retirer cette ligne avec les vraies valeurs.

### Version

Le Store refuse une version qui commence par 0 et se réserve le quatrième
nombre. Le paquet porte donc le premier nombre **plus un** : 0.69.1 devient
1.69.1.0, et 1.0.0 deviendra 2.0.0.0. L'application, elle, affiche toujours sa
vraie version.

### Soumission

- Le produit doit être de type **MSIX or PWA app**. Le type d'un produit ne se
  change pas dans Partner Center : pour un produit créé en « EXE or MSI app »,
  il faut le demander au support, ou créer un nouveau produit.
- `runFullTrust` est une capacité restreinte : la page **Submission options**
  demande à quoi elle sert. Par exemple : « Desktop (Win32) application built
  with Tauri. It needs full trust to register global keyboard shortcuts, display
  overlays above the game, read the game's log file and capture the screen
  regions chosen by the user for OCR. »
- L'application utilise le réseau, un compte et le micro : une URL de politique
  de confidentialité est à fournir.

### Ce qui change dans l'application

- **Mises à jour** : le Store s'en charge. L'application ne cherche plus de
  release GitHub, et **Paramètres › Mises à jour** ouvre le Store
  (`src-tauri/src/store.rs`).
- **Données** : Windows [redirige les nouveaux fichiers](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes#appdata-operations-on-windows-10-version-1903-and-later)
  d'`AppData` vers `%LOCALAPPDATA%\Packages\<paquet>\LocalCache`, journal
  compris, mais continue de lire et d'écrire ceux qui existent déjà. Un joueur
  qui passe du `.exe` au Store garde donc ses réglages et sa session, à
  condition de ne pas cocher la suppression des données en désinstallant le
  `.exe`. Les deux versions peuvent cohabiter : désinstaller l'ancienne évite
  d'en lancer deux.
- **WebView2** : un paquet ne peut pas l'installer. Windows 11 l'a toujours, et
  presque tous les Windows 10 ; sinon l'application le dit et ouvre la page de
  téléchargement.

### Ce que fait la CI

`.github/workflows/microsoft-store.yml` construit le paquet sur les tags `v*`, à
la demande, et sur les pull requests qui touchent à l'empaquetage. Elle en signe
une copie avec un certificat jetable, l'installe et vérifie que l'application
démarre (`scripts/msix-smoke.ps1`).

Le paquet est publié en artefact `nexus-app-microsoft-store` (90 jours) et, pour
un tag, **attaché à la release**. Comme `release.yml`, le workflow exige que la
release existe et le vérifie avant de compiler.

## Mises à jour

L'application interroge la dernière release GitHub au démarrage puis toutes les
six heures. Si elle annonce une version **supérieure** à celle du binaire en
cours, une notification le dit ; un clic dessus ouvre **Paramètres → Mises à
jour**, où l'on voit la version, les notes de release, et un bouton qui
télécharge et installe. Rien ne s'installe sans ce clic. La version du Microsoft
Store fait exception : c'est lui qui la met à jour.

Ce qui rend la notification nécessaire : la fenêtre principale est presque
toujours rangée. Elle porte donc une route (`/settings`), et le clic ramène la
fenêtre dessus — c'est le seul cas où un toast fait autre chose que disparaître.

Sous Windows, l'installateur NSIS est lancé en mode `passive` (`/P /R`) : le
greffon termine le processus lui-même juste après l'avoir lancé, et
l'installateur relance l'application. Rien de ce qui suit l'appel ne s'exécute,
ce qui est pourquoi l'écran reste sur « Téléchargement… ».

### Signature

Le greffon refuse toute mise à jour qu'il ne peut pas vérifier, d'où une paire
de clés minisign. La **publique** est versionnée dans
`plugins.updater.pubkey` (`src-tauri/tauri.conf.json`), identifiant
`C301B23CC68E65F2` — c'est son rôle d'être connue de tous.

La **privée** n'existe que chez qui publie, et dans les secrets du dépôt :

| Secret                               | Contenu                            |
| ------------------------------------ | ---------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | le contenu du fichier `.key`       |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | le mot de passe choisi à sa création |

Sans eux, l'étape de build de `release.yml` échoue franchement plutôt que de
publier des installateurs que personne ne pourra installer.

Pour en refaire une — la privée perdue, la paire est à remplacer, et les
versions déjà installées ne pourront plus se mettre à jour d'elles-mêmes :

```bash
npm run tauri signer generate -- -w "$HOME/.tauri/nexus-app.key"
```

La sortie donne la clé publique à recopier dans la configuration, et le fichier
`.key` à déposer dans les secrets.

### Ce que publie la CI

`release.yml` construit avec `--config src-tauri/updater.conf.json`, qui ajoute
`createUpdaterArtifacts` : le bundler signe alors chaque installateur et écrit
un `.sig` à côté. Ce réglage est tenu **hors** de `tauri.conf.json` pour que la
CI des pull requests, qui n'a pas de clé, continue de compiler.

Le workflow attache ensuite un `latest.json` à la release :

```json
{
  "version": "0.6.0",
  "notes": "le corps de la release, tel qu'écrit à la main",
  "pub_date": "2026-08-01T12:00:00.0000000Z",
  "platforms": {
    "windows-x86_64": { "signature": "…", "url": "https://github.com/…" }
  }
}
```

L'URL y est relue **depuis les assets de la release** plutôt que construite : en
publiant, GitHub remplace les espaces des noms de fichiers par des points
(`Nexus App_0.6.0_x64-setup.exe` devient `Nexus.App_0.6.0_x64-setup.exe`).

L'application lit ce fichier via
`https://github.com/NexusCorpSC/nexus-app/releases/latest/download/latest.json`,
qui ne résout que vers la dernière release **publiée** : tant qu'elle reste en
brouillon, personne ne se voit proposer la mise à jour.
