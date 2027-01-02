# Changelog

## [0.38.0](https://github.com/tutur3u/platform/compare/sdk-v0.37.0...sdk-v0.38.0) (2026-12-31)


### Features

* **calendar:** use one lookup for events and connections ([#8763](https://github.com/tutur3u/platform/pull/8763))
* **ci:** verify routine fast-forward landings in the Git guard ([#8656](https://github.com/tutur3u/platform/pull/8656))
* **sdk:** wait for disk space before running heavy jobs ([#8551](https://github.com/tutur3u/platform/pull/8551))
* **tasks:** move deleted boards to the trash and add `--permanent` to delete them for good ([#8728](https://github.com/tutur3u/platform/pull/8728))


### Bug Fixes

* **sdk:** check macOS available capacity and physical headroom for jobs ([#8785](https://github.com/tutur3u/platform/pull/8785))

## [0.37.0](https://github.com/tutur3u/platform/compare/sdk-v0.36.0...sdk-v0.37.0) (2026-12-28)


### Features

* **sdk:** check tags, commit texts and new issues in the Git guard ([#8525](https://github.com/tutur3u/platform/pull/8525))

## [0.36.0](https://github.com/tutur3u/platform/compare/sdk-v0.35.0...sdk-v0.36.0) (2026-12-28)


### Features

* **sdk:** allow creation of ordinary work branches in the Git guard ([9b1cba0](https://github.com/tutur3u/platform/commit/9b1cba02583f142f7b51f1a1adb18f49dc2ddee3))
* **sdk:** follow the pull request rule in the Git guard ([#8494](https://github.com/tutur3u/platform/pull/8494))

## [0.35.0](https://github.com/tutur3u/platform/compare/sdk-v0.34.1...sdk-v0.35.0) (2026-12-24)


### Features

* **cli:** mark hidden wallet balances in ttr finance ([e68c2cb](https://github.com/tutur3u/platform/commit/e68c2cbb8d966ac72dd4195b927627e9b1ec2c37))
* **finance:** keep the currency of a budget limit ([2be0435](https://github.com/tutur3u/platform/commit/2be043592df677284afd8fb6c06867ccc583d1c8))
* **sdk:** add ttr finance instruments CLI commands behind feature flag ([d90e89e](https://github.com/tutur3u/platform/commit/d90e89e06e4c5d0c040f58bb236ad69301ddb321))
* **sdk:** let bind() clear a workspace binding ([e769b86](https://github.com/tutur3u/platform/commit/e769b86a7f4cdd8595bed62603e8a8a2c3eaced0))
* **sdk:** let the ttr CLI clear a workspace binding ([36225a3](https://github.com/tutur3u/platform/commit/36225a3a010ab65a9fd367c41c595013b30cf9fd))
* **sdk:** link the existing payment when adding a certificate lot ([14fe049](https://github.com/tutur3u/platform/commit/14fe049a69f3dbf5a43d84199a72a0a54bff569d))
* **sdk:** list certificate commands in the CLI help and add price and tier ([0d8a419](https://github.com/tutur3u/platform/commit/0d8a419b282e40a311e258d884d901c9ef32872a))


### Bug Fixes

* **api:** send Retry-After on route 429s; never retry bulk routes ([71ab410](https://github.com/tutur3u/platform/commit/71ab41072e451d96484b86baaa9eb413f218a902))
* **finance:** checkpoint instrument guards ([c52fc79](https://github.com/tutur3u/platform/commit/c52fc7961db27396ba3f422477f2a24a4ca9405c))
* **finance:** give a budget without a currency the one its totals use ([cc05d95](https://github.com/tutur3u/platform/commit/cc05d95579200408d226170aa8ca0f9c7d5b84e7))
* **finance:** keep instrument products in the workspace currency ([08d9429](https://github.com/tutur3u/platform/commit/08d9429032a2f6600512a92788f6b655ed14d48d))
* **finance:** require a face value outside VND and refuse empty coupons ([5b686a2](https://github.com/tutur3u/platform/commit/5b686a235491bc1c1da39b18706bda627cecc31c))
* **sdk:** accept the options of the certificate commands ([6395cac](https://github.com/tutur3u/platform/commit/6395cacb49300f7c53c1bf60fbf3483f9507fa4e))
* **sdk:** record nothing for certificate entries with --dry-run ([988f91a](https://github.com/tutur3u/platform/commit/988f91a7f77f7d2fc6ac8db425b4f3688297f00e))
* **sdk:** refuse options a certificate action does not use ([1752d73](https://github.com/tutur3u/platform/commit/1752d734e747a425ca1a6214c2aa231d6e423d88))
* **sdk:** say how to turn on the certificate commands ([4d23cb0](https://github.com/tutur3u/platform/commit/4d23cb0bf1f8bfa30f525f6586bf9bc1fc9053a7))
* **sdk:** use the mounted dashboard for devbox setup ([b045d63](https://github.com/tutur3u/platform/commit/b045d6380506df9e4769313b8660cef6de6ca990))

## [0.34.1](https://github.com/tutur3u/platform/compare/sdk-v0.34.0...sdk-v0.34.1) (2026-12-20)


### Bug Fixes

* **cli:** make bare ttr upgrade's no-downgrade check hold under the lock ([587505c](https://github.com/tutur3u/platform/commit/587505c9ce940186489bd3d5691dc492e20eeff7))
* **cli:** upgrade the side-by-side store instead of bun i -g ([5cc2c81](https://github.com/tutur3u/platform/commit/5cc2c8198b587e8c7b04fad9a19d7a32c1f3bb03))

## [0.34.0](https://github.com/tutur3u/platform/compare/sdk-v0.33.0...sdk-v0.34.0) (2026-12-19)


### Features

* **cli:** add EduFest event-day operations commands ([78053af](https://github.com/tutur3u/platform/commit/78053af4f2cc6284284e2227d96aa5edef75edf0))
* **cli:** archive and unarchive finance wallets ([83391a9](https://github.com/tutur3u/platform/commit/83391a963356694195040b00bc57c82494a3865c))
* **mail:** redeliver catch-all mail into the recipient mailbox ([91cb1e5](https://github.com/tutur3u/platform/commit/91cb1e556ea027b857249d355dc2ca5981e92d01))
* **research:** add ttr research up and node add ([717743f](https://github.com/tutur3u/platform/commit/717743fe9209d1f3facdcd61995260185a0d70e4))
* **sdk:** add ttr research ([50655d9](https://github.com/tutur3u/platform/commit/50655d931d1065a5344ea3cdd898d4b64d580ed6))
* **wiki:** add CLI search and page editing commands ([a7de4e2](https://github.com/tutur3u/platform/commit/a7de4e24183e0ae4eafe672b43e6c93f02b3e955))
* **wiki:** manage sharing and members from the CLI ([a4a4575](https://github.com/tutur3u/platform/commit/a4a4575d6d596cb6200458d6ab2d5c9bb163e12b))


### Bug Fixes

* **cli:** enforce secure open modes in fence staging and cover Linux zombie probes ([88ef6b7](https://github.com/tutur3u/platform/commit/88ef6b7b0c8779f388e3f4a378c5c01bae8cc282))
* **cli:** harden EduFest operator sessions and retries ([dffea51](https://github.com/tutur3u/platform/commit/dffea513b37f0091eb9a134b9c6b27bffe03f5d2))
* **cli:** keep browser headers out of QA session requests ([fdf7364](https://github.com/tutur3u/platform/commit/fdf7364fcce207940c4ee965a502043969a19f17))
* **cli:** preserve EduFest incident timeline cells ([4d0b139](https://github.com/tutur3u/platform/commit/4d0b139b359cb51fb40261a4d7e1630dd07fc54e))
* **cli:** preserve one-shot QA session transport ([9d18eb1](https://github.com/tutur3u/platform/commit/9d18eb1d85c8e1193278c745550e553bf550e5cd))
* **cli:** protect EduFest credentials and serialize local state ([1404d9f](https://github.com/tutur3u/platform/commit/1404d9f9f2baa0c23e052dfd7e9507d99fd2e2a4))
* **cli:** recheck EduFest credentials after confirmation ([4360b10](https://github.com/tutur3u/platform/commit/4360b10eb2aa43b536f88dfde859ddd0e25aa5e7))
* **cli:** reconcile Upskii QA provisioning and cleanup ([a4279e1](https://github.com/tutur3u/platform/commit/a4279e1332b9e06807e98acdd836f953b06717d6))
* **cli:** recover wedged slot release, zombie reclaim fences, and stale slot status ([bcba765](https://github.com/tutur3u/platform/commit/bcba765140e9c4e0ea48d4b9d78a57661db66158))
* **cli:** retire legacy Upskii QA credential lookup ([2b66c48](https://github.com/tutur3u/platform/commit/2b66c48bbde14130b2d47a7f3dd1ccdc82fc04e6))
* **sdk:** isolate CLI policy tests from host state ([fc27c7f](https://github.com/tutur3u/platform/commit/fc27c7f66a8956f3fc645d3b2ecf325c7cbce0fe))
* **sdk:** pass a Buffer to the CI cache seal cipher ([0e81f1c](https://github.com/tutur3u/platform/commit/0e81f1c9ec79e6d18d9af7548b67af3efcd695d5))
* **sdk:** read guest-verification action from stripped positionals[0] ([b148bd4](https://github.com/tutur3u/platform/commit/b148bd4532a1c3a1bf71e2d8b202b1a9088142c6))
* **sdk:** report whether the QA run workspace was deleted in cleanup output ([ae707f8](https://github.com/tutur3u/platform/commit/ae707f894f654bed249f5d774f6f7933eae6632f))
* **sdk:** run ttr research only from a trusted checkout ([84e49f5](https://github.com/tutur3u/platform/commit/84e49f58c5c802b7f9ee89a3c47a6eb18202df24))
* **sdk:** trust the ttr research link record only in the user's custody ([a888f30](https://github.com/tutur3u/platform/commit/a888f30f8c5199f141ce18a4715f9fa0638600eb))
* **security:** eliminate markdown ReDoS and escape audit log pipe delimiters ([c4f1f6e](https://github.com/tutur3u/platform/commit/c4f1f6e3b75783f3805b54301ce861cdf54eabfe))
* **wiki:** carry moved path refusals across import chunks ([0cee331](https://github.com/tutur3u/platform/commit/0cee331e4881baf4d34032be5adf7ad32f651b94))
* **wiki:** guard CLI imports and page edits ([03f54f0](https://github.com/tutur3u/platform/commit/03f54f0823af723698022f8e7e18614335f98d22))
* **wiki:** require an approved public docs import on apply ([e3533d5](https://github.com/tutur3u/platform/commit/e3533d59b112a1b814bbfea0ae8587d62950ff19))
* **wiki:** verify public imports and pin the Lumen reader ([d8e8404](https://github.com/tutur3u/platform/commit/d8e8404f1a14c9e3c909d9fe611b16cd1736093a))

## [0.33.0](https://github.com/tutur3u/platform/compare/sdk-v0.32.0...sdk-v0.33.0) (2026-12-02)


### Features

* **cli:** add ttr login remote and revocable CLI sessions ([ee09349](https://github.com/tutur3u/platform/commit/ee09349751faa0ad0029c85ede79b6b0ac73265e))
* **cli:** improve IP operator recovery workflows ([eb9b68e](https://github.com/tutur3u/platform/commit/eb9b68e10b724bf29d897b2dfdc0bf81befa954c))
* **cli:** list workspace members and set pending invite roles ([2646db0](https://github.com/tutur3u/platform/commit/2646db066b56f87d8c7be5a4ed7f1ae2f04052c7))
* **cli:** manage AI model entitlements and sync ([19b80ad](https://github.com/tutur3u/platform/commit/19b80ad87535cf2876855d54d1df31d558e6fdad))
* **cli:** manage platform Shortener links ([925602e](https://github.com/tutur3u/platform/commit/925602e30aefdd88381965ecffd27a4c3b2ffab4))
* **cli:** provision disposable Upskii demo class sessions ([58e7352](https://github.com/tutur3u/platform/commit/58e7352a0b71c4556c89e75ce53115210e292fea))
* **cli:** read EduFest showcase observations ([3faa5a7](https://github.com/tutur3u/platform/commit/3faa5a78297e4589adf3fb45ae6083790c097024))
* **deploy:** expose operator status in ttr ([75bee01](https://github.com/tutur3u/platform/commit/75bee01516c0d03462136208d2e677a753faab6a))
* **finance:** let workspaces hide members of excluded groups from pending ([8812fe5](https://github.com/tutur3u/platform/commit/8812fe59cf74dd53bf77d6ac4a073c201456ead4))
* **mail:** add audited staff mailbox inspect and grant ([2eb26cd](https://github.com/tutur3u/platform/commit/2eb26cd321520fd6b2e5177045a581acd1e7a786))
* **meet:** assign event rooms to an owning workspace ([e65d76f](https://github.com/tutur3u/platform/commit/e65d76f4a911c3446aaed28bfdd1098960566f83))
* **meet:** enforce event room administration and admission ([f086200](https://github.com/tutur3u/platform/commit/f086200dc6cb76c0e1617dec14455fd0e5b6fda4))
* **meet:** let workspace admins and staff fix a blocked Mira ([38341fa](https://github.com/tutur3u/platform/commit/38341fa796578bbe060bcfa9bc7c8573b2cb474e))
* **qa:** add Meet QA guest sessions and staff guest-verification overrides ([192cf7c](https://github.com/tutur3u/platform/commit/192cf7c5dbfb9b2d7145d5b128807e221f293d66))
* **qa:** enable linked Upskii class grant callers ([7a87fa6](https://github.com/tutur3u/platform/commit/7a87fa63e5d4eb9ac312fa55b94f9660ef4930b5))
* **qa:** provision expiring Meet workspace admin sessions ([df38c8f](https://github.com/tutur3u/platform/commit/df38c8f921dae491eece59e284a2a30b450ed57b))
* **sdk:** add priority tickets and bounded aging to ttr resources ([f31b0d9](https://github.com/tutur3u/platform/commit/f31b0d9d22717f1ee1725e4e64945734367111c2))
* **sdk:** add read-only Workers logs and tail commands ([17877bb](https://github.com/tutur3u/platform/commit/17877bb0bffd5aadcdd5e4ac05e6ad60e59e35ad))
* **sdk:** add scoped ttr drive upload, list, and stat commands ([af4ea0b](https://github.com/tutur3u/platform/commit/af4ea0b6c6ec16bb2c0c705d07c20da99fa64d32))
* **wiki:** add Tuturuuu Wiki and Markdown support for Tuturuuu Docs ([6f962bf](https://github.com/tutur3u/platform/commit/6f962bf050b8c91755b47be2c160af2d670d1480))

### Bug Fixes

* **ci:** keep package release gates dependency-free ([e50cfdc](https://github.com/tutur3u/platform/commit/e50cfdc7c45c29b1cea695401a5d7fa79096b05a))
* **cli:** accept Upskii profile item descriptions up to 4,000 characters ([ed339b1](https://github.com/tutur3u/platform/commit/ed339b15961e35a67f84b895800bd23bc0c3d539))
* **cli:** declare accepted event room flags ([4045bd8](https://github.com/tutur3u/platform/commit/4045bd82f1ec2198acfade0e9a054d1c845bfad5))
* **cli:** enforce cached GitHub CI reads in gh guard ([92f74c0](https://github.com/tutur3u/platform/commit/92f74c0759337e1bd96defc12a2038ede9837237))
* **cli:** harden Upskii QA demo revoke, run directories and credential reads ([adec75d](https://github.com/tutur3u/platform/commit/adec75dc4340744d0d8800c487c151e88b18a401))
* **cli:** harden Upskii QA settings input, run writes and operator binding ([fc2867e](https://github.com/tutur3u/platform/commit/fc2867e7518fd8c2179349d65977c441733eb3aa))
* **cli:** never echo Upskii settings keys and refuse encoded key material ([444b02f](https://github.com/tutur3u/platform/commit/444b02faf6ec72c013bf91c207e267fb9a0bc2df))
* **cli:** package the Meet event room schema ([c2ab1f2](https://github.com/tutur3u/platform/commit/c2ab1f2ee0e19319aa43a65af9a3c24bc4d3a80c))
* **cli:** recover crashed admission reclaim locks ([327c54a](https://github.com/tutur3u/platform/commit/327c54a903d18c842ca3d30e670b9c284959955e))
* **cli:** renew operator MFA through browser step-up ([9d4ca48](https://github.com/tutur3u/platform/commit/9d4ca48c954c08b665c888e60b03bdeeb3add8cf))
* **cli:** revoke a pre-cohort Upskii demo learner at its exact legacy identity ([47f015a](https://github.com/tutur3u/platform/commit/47f015ae149de27fe2798708bd2b01855830fc41))
* **cli:** revoke an Upskii QA demo account only after a verified lookup ([f7f7081](https://github.com/tutur3u/platform/commit/f7f7081f4d63c8f8898ca44c1263bbbddea832bc))
* **cli:** revoke an Upskii QA demo account only inside the run's cohort ([ac0f7b3](https://github.com/tutur3u/platform/commit/ac0f7b3d31b83709b5a08c2bed3108410c6b19fc))
* **cli:** route Shortener options to their action parser ([05fc1ba](https://github.com/tutur3u/platform/commit/05fc1baadcda3e6584ef27a9bae53eaf64200f13))
* **cli:** secure Upskii demo revocation and settings updates ([bf441dc](https://github.com/tutur3u/platform/commit/bf441dcaf169c960a0e592b96f61c1e07f26dba4))
* **cli:** validate Upskii settings updates against each section's schema ([fc1a6d8](https://github.com/tutur3u/platform/commit/fc1a6d873a4af88538d59cf78006eecda9a14726))
* **drive:** support workspace uploads from the CLI ([fb3b85b](https://github.com/tutur3u/platform/commit/fb3b85b72280ff295477255d9420f19231fbe0c1))
* **meet:** keep Meet Mira changes within repository gates ([01fcb72](https://github.com/tutur3u/platform/commit/01fcb723376a8b90eaf051c68312ce7145bf5bb2))
* **meet:** preserve call admission during event-room rollout ([fdec959](https://github.com/tutur3u/platform/commit/fdec959b3c99c46e29df6bf6a4f47675d834d74f))
* **qa:** report Auth rate limits and bound session retries ([b27b105](https://github.com/tutur3u/platform/commit/b27b105bf68c87b48ef8d9ddd7eed3fc40fa7042))
* **qa:** save fixture profiles before account activation ([4f2f2b3](https://github.com/tutur3u/platform/commit/4f2f2b38ba18b89448372622dfbb96600150a5b9))
* **sdk:** align Docker image prune estimates with daemon eligibility ([9dbeae8](https://github.com/tutur3u/platform/commit/9dbeae833db9316d4ec5d8c517fd7f8d799c9e4a))
* **sdk:** approve wiki-core source/scan.ts as a portable source ([3e230bb](https://github.com/tutur3u/platform/commit/3e230bba55e1278ae1a930b3ab4ef4d975b8e35d))
* **sdk:** close qa provisioning CLI gaps ([5ae3ed3](https://github.com/tutur3u/platform/commit/5ae3ed3e249fdf5d3e8ad58a7b61acf35fb7011c))
* **sdk:** enforce registry-only release dependencies ([3d909c9](https://github.com/tutur3u/platform/commit/3d909c9cb48fc30c8d762df988344a606b24cd46))
* **sdk:** install only runtime dependencies for CLI releases ([1501a69](https://github.com/tutur3u/platform/commit/1501a69fae8bb9254375a7cbfbf3c8cf25745fd3))
* **sdk:** mint fresh Drive session before upload finalization ([7f7899d](https://github.com/tutur3u/platform/commit/7f7899dd3057764342d161bf577ae73a9853dd29))
* **sdk:** preserve disk policy across resource dispatch ([160e96d](https://github.com/tutur3u/platform/commit/160e96dd41165a8c325c589ad9a2f127c66eff94))
* **sdk:** redact CLI option values and screen settings credentials ([97d29da](https://github.com/tutur3u/platform/commit/97d29da5ad0eff2275cfe719c2b6de3827c86648))
* **sdk:** redact Upskii CLI environment and settings credentials ([0110b11](https://github.com/tutur3u/platform/commit/0110b11a7f1387db8f1026fadf637e0325b45e7b))
* **sdk:** reject malformed CLI flags and show workspace request targets ([9c93170](https://github.com/tutur3u/platform/commit/9c93170d81a55af360e9ac961592e031a0f7523d))
* **sdk:** require operator approval for disk admission overrides ([f9579d9](https://github.com/tutur3u/platform/commit/f9579d98fc7748f316e17e26a68ed97a3609ae19))
* **sdk:** screen common short Base32 seed lengths ([3e7f8a7](https://github.com/tutur3u/platform/commit/3e7f8a796f547f3f41cd1d5ba55abf6faf02e13f))
* **sdk:** screen Upskii settings assignments and bare links ([000c4ca](https://github.com/tutur3u/platform/commit/000c4ca058b0a4182c2a4df73522907a39684ce8))
* **sdk:** screen Upskii settings credentials and redact QA errors ([1ebe6eb](https://github.com/tutur3u/platform/commit/1ebe6ebc40e7204e111ccdfc5c59efc1d5cb39e8))
* **sdk:** validate CLI install manifests and publish metadata ([d3c636c](https://github.com/tutur3u/platform/commit/d3c636cf235c658a40e926b4e3aee01113f6b101))
* **security:** harden CodeQL flagged code paths ([37e0120](https://github.com/tutur3u/platform/commit/37e01200062491a42c5fa164f36d89130169d0e2))

## [0.32.0](https://github.com/tutur3u/platform/compare/sdk-v0.31.0...sdk-v0.32.0) (2026-11-28)


### Features

* **agent-quota:** add fleet snapshots and seat selection ([be1b485](https://github.com/tutur3u/platform/commit/be1b485cf2dc399715ffde8797d551712b440d5c))
* **cli:** add cached, deduplicated ttr ci status and wait ([c2b8dbd](https://github.com/tutur3u/platform/commit/c2b8dbdf2ca4305b8093159ad1d8b5e9e9c65af1))
* **cli:** add product commands for QA accounts and sessions ([4b8a02c](https://github.com/tutur3u/platform/commit/4b8a02c8c528cadf40278fa28c21507e37729d77))
* **cli:** add staff IP abuse operator commands ([17d04f8](https://github.com/tutur3u/platform/commit/17d04f8868929da36f1aef6b4fa3e9f4876bbb30))
* **cli:** issue disposable Upskii QA accounts and sessions ([5f3723e](https://github.com/tutur3u/platform/commit/5f3723e3dac2f403005c2677dea50016c1ecc8e9))
* **cli:** read IEEAI handbook statistics ([08b1d0d](https://github.com/tutur3u/platform/commit/08b1d0deb230dadb6c0b0ec06695ab4f0fb2f827))
* **e2e:** wire ttr external upskii read-only pre-flight into Upskii production E2E harness ([7cb650d](https://github.com/tutur3u/platform/commit/7cb650d07d12d0951493768e203fc282c2138729))
* **sdk:** add P2-P5 upskii subfamilies, ttr infra, ttr db, completions, and docs ([9c7a1ba](https://github.com/tutur3u/platform/commit/9c7a1ba98c3fa2148941d7a19cd3d096125ed94f))
* **sdk:** add Phase 0 CLI foundation and P1 external upskii commands ([5c25d07](https://github.com/tutur3u/platform/commit/5c25d07783fe8d24fb8c22a9c2d5f3014f879907))


### Bug Fixes

* **agent-quota:** apply native run blocks before seating ([ad9b7b1](https://github.com/tutur3u/platform/commit/ad9b7b1f42a40125e9b0be2919706794cf7c66c7))
* **agent-quota:** render fleet quota windows in the ledger ([317d8b8](https://github.com/tutur3u/platform/commit/317d8b89d892ac68493657edc35ed1866720fc08))
* **agent-quota:** surface authentication and stale resets ([d1d9558](https://github.com/tutur3u/platform/commit/d1d95580d512af2a0dd472882d2698746e663b38))
* **agent-quota:** verify native per-seat Antigravity usage ([8a92864](https://github.com/tutur3u/platform/commit/8a9286423326c56d844e9977a74acdfff1f907a0))
* **cli:** fence fleet CI lock recovery and clarify help ([9e508fa](https://github.com/tutur3u/platform/commit/9e508fabf04407de1ad09cc1efb15baf6f44a442))
* **cli:** satisfy IEEAI route and fixture checks ([62e8154](https://github.com/tutur3u/platform/commit/62e81545300f44a7ccc0e0c4e8ab91ddb459f1a4))
* **sdk:** align ttr external upskii routes, prod cookie domain, and D1 telemetry with live prod ([f42316f](https://github.com/tutur3u/platform/commit/f42316f421021b41b0ad074a7538a10d195f7fa5))
* **sdk:** fix live prod infra origin, Cloudflare edge cookies, and macOS db rls-check batching ([9db8eab](https://github.com/tutur3u/platform/commit/9db8eabc625dd345247e65381f73a38b35802a56))
* **sdk:** name surviving owners in resources reclaim preview ([1515e2a](https://github.com/tutur3u/platform/commit/1515e2a33a2984c80dea995366defc5fb954a83e))
* **sdk:** resolve CodeQL URL-check and fs-race findings in CLI tests ([a82404c](https://github.com/tutur3u/platform/commit/a82404c20c9fc4077a109b28c9d982d325e1aba4))

## [0.31.0](https://github.com/tutur3u/platform/compare/sdk-v0.30.0...sdk-v0.31.0) (2026-11-25)


### Features

* **accounts:** add HTTPS client and live authorization interface ([2caf60f](https://github.com/tutur3u/platform/commit/2caf60f77591b2c5a25eefbdebc1c4e28f2a520b))
* **accounts:** add staff and fleet account management ([8d50445](https://github.com/tutur3u/platform/commit/8d5044535607e9c103dd0660e4699ea538e10c4a))
* **auth:** registered app logos on sign-in screens ([2776430](https://github.com/tutur3u/platform/commit/27764304cf230167c32bb4dbb7732830b54f90fa))
* **cli:** add ttr employees create and workspace role commands ([28c69b1](https://github.com/tutur3u/platform/commit/28c69b144c765f0a14fa5fd9a6728d288de98b2e))
* **cms:** multi-tenant renderer Worker, published-snapshot delivery and scoped purge ([#8015](https://github.com/tutur3u/platform/issues/8015)) ([9fc01e0](https://github.com/tutur3u/platform/commit/9fc01e08a68b154b55f681e5755dd66bdf338d35))
* **internal-api:** retry limited requests that carry Retry-After ([c9ba4c6](https://github.com/tutur3u/platform/commit/c9ba4c65c5649371dd238c0d0eaa5ca25bc79c61))
* **qa:** provision disposable QA test users with ttr qa users ([28df458](https://github.com/tutur3u/platform/commit/28df458da56618e110842067daef4dd997bb5f2d))
* **sdk:** add Fleet Board CLI commands ([50c4609](https://github.com/tutur3u/platform/commit/50c46095f97a6322577d62e7ba7607390555f1c0))
* **sdk:** add opt-in git guard deny rules for MCP pull-request tools ([b78b8ac](https://github.com/tutur3u/platform/commit/b78b8ac7dafdc31a7288fa48282b749eecfa0c38))
* **sdk:** add read-only fleet inventory ([eb1282c](https://github.com/tutur3u/platform/commit/eb1282c41b22db68b22f48d39cbe7ad7ffae592c))
* **sdk:** add ttr domains commands ([c42f0a0](https://github.com/tutur3u/platform/commit/c42f0a06713956a3d9b619e574e1d564a05a27e0))
* **sdk:** add ttr flags for platform feature flag rules ([e9d46f7](https://github.com/tutur3u/platform/commit/e9d46f70d8a8c3ae8bcfdd37dbefc48fe832d040))
* **sdk:** add ttr git guard to refuse new remote branches and PRs ([2d2d19d](https://github.com/tutur3u/platform/commit/2d2d19dac0b5fb72e54ace9cc681c850ba258202))
* **sdk:** add ttr people commands for the people registry ([1668c8c](https://github.com/tutur3u/platform/commit/1668c8c4d25a5227cfafe0262e33ae2b7787c2b4))
* **sdk:** add ttr tasks comment, link, timeline, status and GitHub import ([68b56bf](https://github.com/tutur3u/platform/commit/68b56bfc12ff42ae917fe3143348da452b33aefd))
* **sdk:** set Turbo concurrency with ttr resources setup --turbo ([b49c390](https://github.com/tutur3u/platform/commit/b49c3902e5443ec3ae6fff984955bb6949290bae))
* **sdk:** show and set board keys in ttr boards key ([b066c32](https://github.com/tutur3u/platform/commit/b066c328f32a7a387fa03f44a7346304108e1391))
* **tasks:** expose read-only description history in the CLI ([a9c7045](https://github.com/tutur3u/platform/commit/a9c7045d954f0371c34cc59867bc35b682427a8a))
* **tasks:** keep human edits to imported tasks on re-runs ([17a40db](https://github.com/tutur3u/platform/commit/17a40db6648722bae55abf79514f66f0a2fac483))
* **tasks:** retain workspace-unique board keys ([e8087b5](https://github.com/tutur3u/platform/commit/e8087b5c7532a7a5a3aea7ee5dd9c5aae1c09d05))
* **tasks:** support first-class Fleet fields in the CLI ([13dad5b](https://github.com/tutur3u/platform/commit/13dad5b02245d372f72b9c06b41832e0bc86fc56))
* **whiteboards:** add the dedicated Whiteboards app ([600e795](https://github.com/tutur3u/platform/commit/600e795ff07404637de9bed87a44b954062f2144))
* **workspace-domains:** read the SaaS zone, apex and fallback origin from config ([8a38689](https://github.com/tutur3u/platform/commit/8a386894505308f1e4ceb3a826caa80ade76f40f))


### Bug Fixes

* **accounts:** narrow sanitized errors without built declarations ([23992cd](https://github.com/tutur3u/platform/commit/23992cda01475774d10cc2a49ed398ac21501847))
* **contacts:** require verified consent for account link repair ([dde408a](https://github.com/tutur3u/platform/commit/dde408aea63a4d56cbea32a6c11feb4f1ad9b754))
* **deps:** resolve scheduled high security advisories ([7326743](https://github.com/tutur3u/platform/commit/73267435ef7a19862abed3bd9a960699acf54e8c))
* **meet:** answer the abuse challenge on the first-use name form ([51fc6d8](https://github.com/tutur3u/platform/commit/51fc6d87c683e8ec940ed0893f879079f2e142a8))
* **playground:** cover the exported guest log flag and log runner refusals ([a6b4623](https://github.com/tutur3u/platform/commit/a6b462324bc1c7bf390200e6a800ba4af33521c0))
* **playground:** preserve exports alongside large binaries ([4267045](https://github.com/tutur3u/platform/commit/42670455ad154f8d399bcc96165d16528e401698))
* **playground:** satisfy type checks, sort messages and format run fixes ([bd9b609](https://github.com/tutur3u/platform/commit/bd9b6095a241d361e871bca7026659ad1e371e86))
* **qa:** report the error code of a failed QA account step ([c85c20f](https://github.com/tutur3u/platform/commit/c85c20f32564aefb55365d87679b189d534b6bc0))
* **qa:** run QA test user expiry cleanup in the Cron Control Worker ([adccaa4](https://github.com/tutur3u/platform/commit/adccaa4f56d02f5f32208902a3304495338c8ff0))
* **qa:** surface the failed step and run when every QA account fails ([9ac9d19](https://github.com/tutur3u/platform/commit/9ac9d19b68a5f1cfecf031c89cc9535d13288c1d))
* **runtime:** preserve global fetch receivers across Worker clients ([c163138](https://github.com/tutur3u/platform/commit/c163138c41b8f3a6fc032d18874ab90496d78be6))
* **sdk:** harden ttr people hidden input and masked output ([aa38676](https://github.com/tutur3u/platform/commit/aa38676c2a8baa90ef0f833b08c2c24a2208d326))
* **sdk:** isolate Vitest subprocess fixtures from host shims ([66eb4b6](https://github.com/tutur3u/platform/commit/66eb4b6168bd8698012e7b2c66cc0bda9a7135ba))
* **sdk:** judge resource shims by their own runtime ([9135576](https://github.com/tutur3u/platform/commit/91355761fe1ff4e8f95e3a3c2658ac4be6fc76c4))
* **sdk:** keep the GitHub import cache private ([1924cb5](https://github.com/tutur3u/platform/commit/1924cb5dcc66eb1c57635b704a4b14979321c491))
* **sdk:** package fleet effect orchestration ([c1aa0ed](https://github.com/tutur3u/platform/commit/c1aa0ed34eb9713e03f832475e024dacadda0daa))
* **sdk:** recover dead resource slots before launcher setup ([ccf9350](https://github.com/tutur3u/platform/commit/ccf9350199d86d1cf0bc400b8a2b8b1b56cabc3a))
* **sdk:** require the Java launcher for playground readiness ([17f3d48](https://github.com/tutur3u/platform/commit/17f3d4827ad075cafaed18bd9787b01a730c82cf))
* **sdk:** skip binary files before validating playground export paths ([43ebc73](https://github.com/tutur3u/platform/commit/43ebc737123470ed32ab5c6afd13a4c33b511df6))
* **sdk:** widen task update payload type ([6e43f9f](https://github.com/tutur3u/platform/commit/6e43f9fada6c3e9b1b5a59c3d7897f05639fdcce))
* **security:** validate credentialed web API origins ([a10294d](https://github.com/tutur3u/platform/commit/a10294dcafc5fce603bc57b74147a17fd00d4741))
* **tasks:** bind imported URLs to GitHub and keep re-imports inside the workspace ([90a3921](https://github.com/tutur3u/platform/commit/90a3921452a88f20d27640f7ca61a81fd5f21e54))
* **tasks:** keep imported links inside the declared repository ([ea69720](https://github.com/tutur3u/platform/commit/ea69720c610df3d1fb5c18f16fbe172189109965))
* **tasks:** reject fleet fields over the database limits with a 400 ([69231b8](https://github.com/tutur3u/platform/commit/69231b8163018a171977bf169fb42320faa9930b))


### Performance Improvements

* **check:** select pre-push packages from a dry Turbo graph ([c5eab5c](https://github.com/tutur3u/platform/commit/c5eab5c220a6eaeca8bebd9823b02362d8734ae2))
* **cms:** revalidate public delivery with ETag and key renderer HTML on delivery version ([06b0444](https://github.com/tutur3u/platform/commit/06b0444a5a09468ea26013ef4e15e269dc1d7e04))

## [0.30.0](https://github.com/tutur3u/platform/compare/sdk-v0.29.0...sdk-v0.30.0) (2026-11-08)


### Features

* **auth:** bind cross-app login handoffs with PKCE and report session assurance ([#7394](https://github.com/tutur3u/platform/issues/7394)) ([1202eb8](https://github.com/tutur3u/platform/commit/1202eb86e09b46a8c7313d6c81c24365eef92a50))


### Bug Fixes

* **release:** preserve cycle compatibility and publication holds ([#7779](https://github.com/tutur3u/platform/issues/7779)) ([ee6e298](https://github.com/tutur3u/platform/commit/ee6e298f623857f543dd74aa7f7d47bb9b0471bf))
* **sdk:** allow the task project mutations module in the portable build ([7478e67](https://github.com/tutur3u/platform/commit/7478e67f027a6ca4435b3dd7ef40895e8566ea09))

## [0.29.0](https://github.com/tutur3u/platform/compare/sdk-v0.28.0...sdk-v0.29.0) (2026-10-24)


### Features

* **sdk:** add cross-project worker-token budgets to ttr resources ([9e7129d](https://github.com/tutur3u/platform/commit/9e7129d1d965a4f91227958a7d0f3f9c43edb1f2)) ([#6558](https://github.com/tutur3u/platform/issues/6558)) ([bb0b74f](https://github.com/tutur3u/platform/commit/bb0b74f78a9f5d74b5b3f67562378c0e17aeab64))
* **sdk:** add guarded global supplier rollout ([9256482](https://github.com/tutur3u/platform/commit/9256482a957f79e3e2938b0bd2cda10795e49a42))
* **sdk:** add trusted dev package channel ([f31cd78](https://github.com/tutur3u/platform/commit/f31cd78319289dea17eb99e01c4445b3e27df41b))
* **sdk:** add trusted dev packages and channel identity ([#6590](https://github.com/tutur3u/platform/issues/6590)) ([62d7dfc](https://github.com/tutur3u/platform/commit/62d7dfc7778d37691b55755c70f4c1d2a6d903b6))
* **sdk:** add ttr storage to analyze and safely reclaim machine disk ([#6476](https://github.com/tutur3u/platform/issues/6476)) ([83523f0](https://github.com/tutur3u/platform/commit/83523f06c632eed1cf5282d91a291cf06c33cd4b))
* **sdk:** add weighted multi-host admission to ttr resources ([#6503](https://github.com/tutur3u/platform/issues/6503)) ([80e46a8](https://github.com/tutur3u/platform/commit/80e46a84c06f251df4488d0272ff8f08bf5d473c))
* **sdk:** automate guarded global supplier rollout and recovery ([#6591](https://github.com/tutur3u/platform/issues/6591)) ([fb1bd34](https://github.com/tutur3u/platform/commit/fb1bd34ab7c9cce1057fb850494b66de9eb00643))
* **sdk:** automatic, ownership-aware low-storage reclaim ([#6500](https://github.com/tutur3u/platform/issues/6500)) ([3d067a5](https://github.com/tutur3u/platform/commit/3d067a500d06ffea47f98588f2161dca2102eda5))
* **sdk:** gate heavy work on disk headroom and skip low-disk runners ([#6480](https://github.com/tutur3u/platform/issues/6480)) ([f0c936d](https://github.com/tutur3u/platform/commit/f0c936dada2ae1e6d445dc60897f63443b9209e1))
* **sdk:** honour an operator host preference order in --hosts admission ([#6513](https://github.com/tutur3u/platform/issues/6513)) ([2ea0e1c](https://github.com/tutur3u/platform/commit/2ea0e1cbef093a57c943e8b1f95a115eca6e7d3d))
* **sdk:** offload saturated resource runs to trusted devbox runners ([#6454](https://github.com/tutur3u/platform/issues/6454)) ([59bce45](https://github.com/tutur3u/platform/commit/59bce451809baf5f62185d172833a99fb5ad0a7c))
* **sdk:** report Turbo cache reuse after resource-managed runs ([#6479](https://github.com/tutur3u/platform/issues/6479)) ([349990f](https://github.com/tutur3u/platform/commit/349990fde270f686f643c28725927e4f3e6dc06b))
* **sdk:** run an exact pushed commit on trusted devbox runners ([#6452](https://github.com/tutur3u/platform/issues/6452)) ([bd19b4e](https://github.com/tutur3u/platform/commit/bd19b4ed8b59c4648ad1300edc9444e5d1443306))


### Bug Fixes

* **cli:** fence DerivedData repository exemption against symlinks ([8eff147](https://github.com/tutur3u/platform/commit/8eff1473e81def1c9a3d88bd2872aecb9334c3ef))
* **devbox:** cancel lost offload creates by key and page logs by run cursor ([aace86b](https://github.com/tutur3u/platform/commit/aace86bdbdef0f44ae31562c61dd2174463a384c))
* **devbox:** fence keyed creates and enforce the commit-run protocol server-side ([d0dd8c6](https://github.com/tutur3u/platform/commit/d0dd8c6b34e0270e46e595c60bd230dcb1644693))
* **devbox:** offload only to runners advertising the commit-run protocol ([72561cc](https://github.com/tutur3u/platform/commit/72561cce0da3c59c6ea52f994ac1815ff555c827))
* **resources:** fence workspace admission and preserve global upgrades ([#6568](https://github.com/tutur3u/platform/issues/6568)) ([68f0638](https://github.com/tutur3u/platform/commit/68f0638fed3bd404916bf0a966b7d163791421a2))
* **resources:** fence workspace bins and preserve global upgrades ([2b2c631](https://github.com/tutur3u/platform/commit/2b2c63171449a8896b9ff20472bfd284f771cc9d))
* **resources:** preserve ownership through protocol upgrades ([25139cf](https://github.com/tutur3u/platform/commit/25139cf6b69a1d24b9fa5a4e945a72d66473ca32))
* **resources:** reject cache takeover and orphan CLI aliases ([89a0fc3](https://github.com/tutur3u/platform/commit/89a0fc3364d4b0ad37967c7ccd30dbd6387b2f2f))
* **resources:** trust global CLI and fence cross-install setup ([8a4ef11](https://github.com/tutur3u/platform/commit/8a4ef11d2f66ba9c8c93400096616a51e0266153))
* **sdk:** admit ambiguous Node resource invocations ([f4c67b2](https://github.com/tutur3u/platform/commit/f4c67b2066318fc77221edd2522229baaab3ec13))
* **sdk:** admit and cap config-driven Node tests ([dc13a70](https://github.com/tutur3u/platform/commit/dc13a70f17f509b0869a47f284cccccc0340d8bf))
* **sdk:** cap the public Playwright test CLI entrypoint ([2b81ea5](https://github.com/tutur3u/platform/commit/2b81ea574d25e65ef53c8f761426049cd37c2cda))
* **sdk:** cascade disk admission checks into auto reclaim ([8b55314](https://github.com/tutur3u/platform/commit/8b55314b616da128645c41db9eb63022aa70f09b))
* **sdk:** check command-volume inodes at every local admission ([ee21382](https://github.com/tutur3u/platform/commit/ee2138254d1aac1932d8be54fecdf8846592c00e))
* **sdk:** drain oversized budget heads and reconcile rollback ([e4f5989](https://github.com/tutur3u/platform/commit/e4f59898bf0e22d5a5a75825a643052ac8e69578))
* **sdk:** exclude shared test fixtures from the portable build ([acf283d](https://github.com/tutur3u/platform/commit/acf283dbf182a074ad4b3b8919c0b60a8b343c68)) ([#6586](https://github.com/tutur3u/platform/issues/6586)) ([a240202](https://github.com/tutur3u/platform/commit/a240202cf9a03d701902a915558566aa993839d8))
* **sdk:** fail toward admission for ambiguous Node option values ([83961be](https://github.com/tutur3u/platform/commit/83961be640281145987ac3b985a77196a4518aa9))
* **sdk:** fence upgrades atomically and cap ambiguous test workers ([3058bca](https://github.com/tutur3u/platform/commit/3058bcae38718db8a7642126c0bd9c1355a0c64c))
* **sdk:** harden rollout recovery and fleet outcome reporting ([bc98c9e](https://github.com/tutur3u/platform/commit/bc98c9e6cad9c68bed7a39f9d4ca4c27be18c821))
* **sdk:** harden ttr resources nested admission and trivial bypass ([#6492](https://github.com/tutur3u/platform/issues/6492)) ([bb5ac64](https://github.com/tutur3u/platform/commit/bb5ac64ffbff72f3a17af3a2ef09e221ff1e1a40))
* **sdk:** hoist regex test so CodeQL can parse portable-build ([8291a33](https://github.com/tutur3u/platform/commit/8291a33a7a1406d357e240a60dbb03ebec6437e4)) ([#6543](https://github.com/tutur3u/platform/issues/6543)) ([8bfff65](https://github.com/tutur3u/platform/commit/8bfff658698cd1fe79a2e15f095296bdfbee83d0))
* **sdk:** identify Turbo summaries from owned process output ([8c3809f](https://github.com/tutur3u/platform/commit/8c3809f27714bd0032d37d1e70de541ff8c2148c))
* **sdk:** identify unmanaged launchers before budget upgrade checks ([c61ad90](https://github.com/tutur3u/platform/commit/c61ad909048fb6d1839bfc719b4350c520213bb8))
* **sdk:** isolate version probes and serialize dev publication ([dde6fec](https://github.com/tutur3u/platform/commit/dde6fec7a7b1dafb0c377da441400cef5bc6b05d))
* **sdk:** merge Node hardening and gate budget rollout ([94717f3](https://github.com/tutur3u/platform/commit/94717f37aad0cd030fa56a930e541dbc278683c7))
* **sdk:** never admit ttr through its own bun shim ([28d8d35](https://github.com/tutur3u/platform/commit/28d8d358a59b00085e5cf6f207a6344cd9c57469))
* **sdk:** preserve holds and nested repositories during reclaim ([95bfa4e](https://github.com/tutur3u/platform/commit/95bfa4e5a857a58141790c5c5c0c9e868d0625f4))
* **sdk:** preserve version contracts and recover dev packing safely ([107e5fd](https://github.com/tutur3u/platform/commit/107e5fddfd5bb588922276dcfa1da74c4e0c7bca))
* **sdk:** prune only identified tmp scratch and pin npm cache cleaning ([c4f3058](https://github.com/tutur3u/platform/commit/c4f30588461b29f8f929936b168772a9c84099e9))
* **sdk:** recognise the shipped CLI admission boundary ([ae48013](https://github.com/tutur3u/platform/commit/ae4801366b6ca72bc88dd50d5edf83fd986eb75d))
* **sdk:** reconcile resource fixtures and portable qualification ([e273523](https://github.com/tutur3u/platform/commit/e273523db0dd1fc62bff1e1ffa9e172b7e9a63fc))
* **sdk:** refuse repositories inside the tmp scratch deleting walk ([3603d5c](https://github.com/tutur3u/platform/commit/3603d5c097bef8fdd831b8d071c8972ce30596fa))
* **sdk:** reserve reclaim capacity and enforce budget workers ([8e24af8](https://github.com/tutur3u/platform/commit/8e24af893bd66bf5634d535e7879ca41ed245f2b))
* **sdk:** snapshot Turbo summaries at spawn without output pipes ([ce24e2c](https://github.com/tutur3u/platform/commit/ce24e2c285fcf80b9e4390d4196592967003ee24))
* **sdk:** use template literals in budget rollout test ([7e4e85e](https://github.com/tutur3u/platform/commit/7e4e85ec02a085c34de99a8cb372cb20b5bfef4b)) ([#6607](https://github.com/tutur3u/platform/issues/6607)) ([9045238](https://github.com/tutur3u/platform/commit/904523842b67add84c6de36cf61bbb77fc4270ba))
* **sdk:** validate trusted devbox executable input ([8319562](https://github.com/tutur3u/platform/commit/83195629745a9524fa3170bc7ddb31453fb35f20)) ([#6583](https://github.com/tutur3u/platform/issues/6583)) ([52c7c3d](https://github.com/tutur3u/platform/commit/52c7c3df008ee20b95f24e0213427dc5ad44be70))
* **security:** correct SDK atomic file typing ([87c7532](https://github.com/tutur3u/platform/commit/87c7532260f81ba8b1361919acb1c7d2107b0389))
* **security:** harden SDK file and token handling ([1a91433](https://github.com/tutur3u/platform/commit/1a91433743d4de9d5c6888e448d373acd7209eb7)) ([#6526](https://github.com/tutur3u/platform/issues/6526)) ([a9e410b](https://github.com/tutur3u/platform/commit/a9e410b8ecee04b3794a949fd47fb517b94173a5))
* **security:** read checked files through one descriptor ([1e42e32](https://github.com/tutur3u/platform/commit/1e42e32de8464fe5df6e6fada69426495cfc1b50)) ([#6608](https://github.com/tutur3u/platform/issues/6608)) ([0c3657f](https://github.com/tutur3u/platform/commit/0c3657f9ec01a1907a8c2375d82582b57d06d204))
* **security:** repair native integrity CI and merge main ([667bfef](https://github.com/tutur3u/platform/commit/667bfef571dbb5b0e201bfa48ba3ed4000b7c522))

## [0.28.0](https://github.com/tutur3u/platform/compare/sdk-v0.27.0...sdk-v0.28.0) (2026-10-17)


### Features

* **cli:** add offline backlog and operational memory ([1767db8](https://github.com/tutur3u/platform/commit/1767db837cd2843840ed357bb9942f5311b4912d)) ([#6251](https://github.com/tutur3u/platform/issues/6251)) ([210373e](https://github.com/tutur3u/platform/commit/210373e4e6401aea6e5c607cb2aff3cee973314d))
* **cli:** add verified local backlog search foundation ([98367b1](https://github.com/tutur3u/platform/commit/98367b16de019e9a601309cac2a7898c35b9778d)) ([#6269](https://github.com/tutur3u/platform/issues/6269)) ([45e3a93](https://github.com/tutur3u/platform/commit/45e3a93cdd444e083ba5fa5b9c4e4f3acd3c7fd3))
* **cli:** register private feedback commands ([a1d9c87](https://github.com/tutur3u/platform/commit/a1d9c875ce918be676d184e036d7210c6785c46d))
* **cli:** register staff feedback commands ([#6063](https://github.com/tutur3u/platform/issues/6063)) ([7001b99](https://github.com/tutur3u/platform/commit/7001b99e3dd228b3abdc93feecb1d79b170c944f))
* **cli:** reuse unchanged native search vectors incrementally ([84c5bc0](https://github.com/tutur3u/platform/commit/84c5bc04154a29b3b5f354a668f050854457a247))
* **cli:** route native backlog search commands ([7d7c10e](https://github.com/tutur3u/platform/commit/7d7c10ed62ce481d147e8130e07fdd3dda6f4faa)) ([#6272](https://github.com/tutur3u/platform/issues/6272)) ([ff98648](https://github.com/tutur3u/platform/commit/ff9864862eb7a4c49da8ed5ebb03307b19d27407))
* **infrastructure:** add employee creation HTTP boundary ([688a0b2](https://github.com/tutur3u/platform/commit/688a0b261d55996c8d86ff27f76f539cf42a7109))
* **infrastructure:** reconcile employee creation orchestration ([9356a36](https://github.com/tutur3u/platform/commit/9356a36872910c28552f494e75c3f89dc79cb543))
* **infrastructure:** reconcile employee restoration HTTP boundary ([7bbcb3b](https://github.com/tutur3u/platform/commit/7bbcb3bc2feab4c8f652f808a6921da92cf7d4bd))
* **infrastructure:** reconcile employee restoration orchestration ([862d22d](https://github.com/tutur3u/platform/commit/862d22dfbfb19c871bb3ecebcc2a4998902d1567))
* **lettin:** compose published collections with public links ([17a22a6](https://github.com/tutur3u/platform/commit/17a22a680b0abcb7417a304b607c126beb86823c))
* **lettin:** reconcile authored fact ordering with current editor ([dd51991](https://github.com/tutur3u/platform/commit/dd51991152131baf1431c224fae9bf9465f21280))
* **lettin:** reconcile character fact labels with current editor ([2b43a9e](https://github.com/tutur3u/platform/commit/2b43a9ef3f2c2a46837ea6f5d636af0a5028a175))
* **lettin:** reconcile private note discard review with current main ([8b19f09](https://github.com/tutur3u/platform/commit/8b19f099af02e65bdf522766f32d44146d843349))
* **lettin:** reconcile private publication preview with main ([9a64c17](https://github.com/tutur3u/platform/commit/9a64c1728e4144cc9f97bcaa4bb4ce20a6819c51))
* **lettin:** reconcile private studio artwork filtering with current main ([e01d4ae](https://github.com/tutur3u/platform/commit/e01d4ae0b933ccf4f6f62ad7bd294225003f10ae))
* **lettin:** reconcile private studio membership filters with main ([bab74a5](https://github.com/tutur3u/platform/commit/bab74a54460659e1b0f64bc42dfc5b1bd58aed6b))
* **lettin:** reconcile private Studio ordering with main ([61feb60](https://github.com/tutur3u/platform/commit/61feb600942de9087ca2f43744c3dcf2b6c3ff64))
* **lettin:** reconcile private studio tag filters with current main ([90b136c](https://github.com/tutur3u/platform/commit/90b136cf39d3ae1eed6fc0e7f4362e485e404cfb))
* **lettin:** reconcile published reading sequence with current main ([a872882](https://github.com/tutur3u/platform/commit/a8728827d0c5fcbf7c380ac637b340b483eaea2f))
* **lettin:** reconcile reviewed import browsing with current main ([cd37cc8](https://github.com/tutur3u/platform/commit/cd37cc8c32138874349be82a807fe57ae4f4e91c))
* **lettin:** reconcile scoped notebook export with main ([5971e66](https://github.com/tutur3u/platform/commit/5971e666bedf639872e58de46e4139fa00adf326))
* **mail:** reconcile connected accounts with main ([3e2eae1](https://github.com/tutur3u/platform/commit/3e2eae1e93d8f03bf6425055f51453a1061aaada))
* **platform:** reconcile public link controls with main ([c07411c](https://github.com/tutur3u/platform/commit/c07411cd829b16a0ea65368e35f8683f1d948eaa))
* reconcile local reader preferences with main ([fd3837a](https://github.com/tutur3u/platform/commit/fd3837a80309507e4eaf2029ca922977411e03a3))
* reconcile published reading statistics with main ([81d7aa3](https://github.com/tutur3u/platform/commit/81d7aa3e4efbad63c84952ef78984d27b84ba1d8))
* reconcile saved library filters and ordering with main ([7d470ba](https://github.com/tutur3u/platform/commit/7d470ba36add3db7a8392e791eac56a4e4275d41))
* **sdk:** add bounded operational assignment contracts ([8f14382](https://github.com/tutur3u/platform/commit/8f143820f2284eae29c16f50490ed1e73384b73d)) ([#6284](https://github.com/tutur3u/platform/issues/6284)) ([d24358e](https://github.com/tutur3u/platform/commit/d24358e2f9918970c7f0b595aade645035d115e9))
* **sdk:** add immutable outcome projection reader ([f1941bb](https://github.com/tutur3u/platform/commit/f1941bb6c14b06af85a8381e7fc60bc6baf81335)) ([#6263](https://github.com/tutur3u/platform/issues/6263)) ([42378ae](https://github.com/tutur3u/platform/commit/42378ae0673c707835ecaeed4b342d8165f39a56))
* **sdk:** add operational peer protocol foundation ([bd62c6c](https://github.com/tutur3u/platform/commit/bd62c6caebf6bad219d0758e7a7970ea37fe7c58)) ([#6252](https://github.com/tutur3u/platform/issues/6252)) ([f55a4b2](https://github.com/tutur3u/platform/commit/f55a4b2181f1bb65b8ab0c3bd1477385e533e3d7))
* **sdk:** add opt-in bounded resource queue lanes ([7518b8a](https://github.com/tutur3u/platform/commit/7518b8a026304a5721aa2db3572fbe6e36e11dae)) ([#6285](https://github.com/tutur3u/platform/issues/6285)) ([a819948](https://github.com/tutur3u/platform/commit/a81994896b42bf48f48b1698352ca8bd6b7fc09c))
* **sdk:** add reversible native outcome graph ([b9c9873](https://github.com/tutur3u/platform/commit/b9c987316739120d6a34b5af6b557acbc41379ec)) ([#6264](https://github.com/tutur3u/platform/issues/6264)) ([b409e6c](https://github.com/tutur3u/platform/commit/b409e6cc7f77f3118a6826ad816f30506a0bb28f))
* **sdk:** prepare private feedback CLI handler ([#6059](https://github.com/tutur3u/platform/issues/6059)) ([89b55da](https://github.com/tutur3u/platform/commit/89b55da36e41aeaad03de2bfa30a5d817d14cd48))
* **supabase:** support scoped server Auth construction ([eec9ea8](https://github.com/tutur3u/platform/commit/eec9ea87c3180c9a4b358705b0c8365e74a46a1a))


### Bug Fixes

* **ci:** provision resource shims before cold runner admission ([88bb83c](https://github.com/tutur3u/platform/commit/88bb83c25e767ced998153b221fbe9e8fd63285d))
* **cli:** admit verified Hugging Face CDN redirect ([2222b5f](https://github.com/tutur3u/platform/commit/2222b5ffe5cbce0a1685b50639cc1bec7ae51e3b))
* **cli:** explicitly disable native embedding weight cache ([f618299](https://github.com/tutur3u/platform/commit/f61829957b199a24290e139a578c65f27577ab79))
* **cli:** package local search resources for NodeNext ([2d5feba](https://github.com/tutur3u/platform/commit/2d5feba1cabbedc0e8895949262bdc4d4d91cbe1))
* **cli:** require explicit private feedback content opt-in ([32165bd](https://github.com/tutur3u/platform/commit/32165bd7b59721ee7780933f035a61c7f43a88d6))
* **cli:** retain sanitized local runtime failure diagnostics ([a97a7c0](https://github.com/tutur3u/platform/commit/a97a7c098c1c42eb660478aebc0929a9b058e1b8))
* **database:** reconcile tutoring absence identity with main ([afd5330](https://github.com/tutur3u/platform/commit/afd53306ed95d7ccc554a1bed3021c16a9a63747))
* **feedback:** qualify bounded staff operation lifetimes ([5d338b1](https://github.com/tutur3u/platform/commit/5d338b1d0417df51870e37464581a06f6a57deb0))
* **feedback:** qualify scoped staff auth transport ([1c5e796](https://github.com/tutur3u/platform/commit/1c5e79691e53eeab19279167f506d1e061e3f652))
* **journal:** reconcile context branch with updated parent ([80cf437](https://github.com/tutur3u/platform/commit/80cf437c9d494e3c0fc4ce9bb6d2fe19c655e2a0))
* **lettin:** bound private writing statistics traversal ([065908f](https://github.com/tutur3u/platform/commit/065908f355303f4da834d79c0fb051dd1bd467f1))
* **lettin:** qualify private notebook import and strip gallery media ([284bc8d](https://github.com/tutur3u/platform/commit/284bc8d57edf1d8f58b908d36fdbf9b3c3ee8d94))
* **lettin:** reconcile optional source references with current main ([bf983c2](https://github.com/tutur3u/platform/commit/bf983c20700dcd97e1ded814ea88f3231ed2ccc2))
* **lettin:** reconcile reviewed private notebook copy with main ([b91bbc8](https://github.com/tutur3u/platform/commit/b91bbc8d580aab48f5f8b74a3575f446939d8fb2))
* **lettin:** retain private progress when restoring published drafts ([ea457e5](https://github.com/tutur3u/platform/commit/ea457e5b514ecaf7cf91e80935307d4083ebe930))
* **meet:** reconcile landed Lettin adapter integration ([629cf21](https://github.com/tutur3u/platform/commit/629cf21338d7e4898cc3d512c93ea50447156306))
* **parley:** reconcile pinned cache runtime with main ([a21ed6d](https://github.com/tutur3u/platform/commit/a21ed6d81c5b68e7f1727c6b8128ee57b88f588f))
* reconcile external project storage analytics with main ([573f414](https://github.com/tutur3u/platform/commit/573f414522a1e77c657cb7b54a43331d1b06922b))
* **sdk:** add bounded opt-in Docker metadata lifecycle diagnostic ([#6329](https://github.com/tutur3u/platform/issues/6329)) ([e7cda9b](https://github.com/tutur3u/platform/commit/e7cda9b453c12dc120c1509047bad9540a2ddf89))
* **sdk:** add opt-in Docker metadata lifecycle diagnostic ([04a68e7](https://github.com/tutur3u/platform/commit/04a68e72ee3b0a4dbea925cf5091066562f847c1))
* **sdk:** bind operation receipts to original history ([ade8aac](https://github.com/tutur3u/platform/commit/ade8aac00ae6026c72bfc28738a863cf9a8f145b))
* **sdk:** index canonical outcome groups and children ([0256040](https://github.com/tutur3u/platform/commit/0256040acc5bfcd2c58dd6f1ae0c57a741ed9750))
* **sdk:** isolate portable public package dependencies ([a67d33f](https://github.com/tutur3u/platform/commit/a67d33f50b10d70c01ab7e67ea003bf4efcaa363))
* **sdk:** keep type checks from emitting build outputs ([9d1bf05](https://github.com/tutur3u/platform/commit/9d1bf0593c316bb9aa95f6fe2d83fd9d37bebf05))
* **sdk:** reconcile package qualification with main ([0bd74e7](https://github.com/tutur3u/platform/commit/0bd74e7f2a16bd46465e1514eb17269c25e9431d))
* **sdk:** reject nonregular shims before reading ([6bf2281](https://github.com/tutur3u/platform/commit/6bf228116581e1ae0a89fae0a69caf6f58fa4440))
* **sdk:** reuse resource shims without implicit provisioning ([#6330](https://github.com/tutur3u/platform/issues/6330)) ([2cb5935](https://github.com/tutur3u/platform/commit/2cb59357d94167b93895aae9186fffe28b71723f))
* **sdk:** separate resource execution from shim provisioning ([ab0cf76](https://github.com/tutur3u/platform/commit/ab0cf76c17785360b418574bbb0b7c766442cb70))
* **sdk:** stabilize resource lane admission and test fixtures ([ca28a62](https://github.com/tutur3u/platform/commit/ca28a62a0e24a3e02e779ab91cdec882a6bf3aae))

## [0.27.0](https://github.com/tutur3u/platform/compare/sdk-v0.26.0...sdk-v0.27.0) (2026-10-04)


### Features

* **devbox:** protect and maintain platform-owned runners ([2e2cb4a](https://github.com/tutur3u/platform/commit/2e2cb4ad84b8b05b94699723b4e44899cd3f249d)) ([#5772](https://github.com/tutur3u/platform/issues/5772)) ([89d289f](https://github.com/tutur3u/platform/commit/89d289f60483ae9154c71faab1f3f306cf1a9cb2))


### Bug Fixes

* **cli:** preserve optional actions in command dispatch ([27b9e20](https://github.com/tutur3u/platform/commit/27b9e20790b02df23a1bf8dad6fda4608add6a74))
* **devboxes:** reserve exact integer host shares ([d282009](https://github.com/tutur3u/platform/commit/d2820097fc84b6b814be24e2f23200dba389ff7b))
* **devbox:** harden fleet maintenance and runner policy repair ([0433d0c](https://github.com/tutur3u/platform/commit/0433d0cd83646ac7fff50d954cb91d4911f431cb))
* **devbox:** preserve service identity and reject truncated fleets ([3aadfb3](https://github.com/tutur3u/platform/commit/3aadfb3b62705050a524c1eead911461903a3b99))
* **devbox:** reject truncated runner snapshots ([8244d01](https://github.com/tutur3u/platform/commit/8244d01768a74642d1550e72fab1a1c5b2715a85))
* **devbox:** report actual host execution policy ([4653c34](https://github.com/tutur3u/platform/commit/4653c34a34cb48e0801d85ace1ce99fef7082a21))
* **devbox:** require policy support for protected services ([d378858](https://github.com/tutur3u/platform/commit/d37885841085f98fae7c2aeb585da0c3da087a93))
* **devbox:** retry shared CLI upgrade contention promptly ([d4d30a3](https://github.com/tutur3u/platform/commit/d4d30a388aaeaac80fac55ddff7675184811336f))
* **devbox:** stop failed dispatch and retain sandbox ownership ([85d1e61](https://github.com/tutur3u/platform/commit/85d1e613e65af1441fa54fc192c24ee359746723))
* **devbox:** tighten protected installer permissions ([fb395bb](https://github.com/tutur3u/platform/commit/fb395bb8d3df5947592d236c652b377ba3eb42b9))
* **devbox:** verify Judge daemon readiness and recover upgrade locks ([16a6660](https://github.com/tutur3u/platform/commit/16a66609b0418e9693725f1f7f4125887f456133))
* **devbox:** wait for admitted creation before stopping ([b1edb12](https://github.com/tutur3u/platform/commit/b1edb127f164fa9ab8cd8598d93eb51faff9b919))
* **identity:** integrate main and order unapplied creator migrations ([5512e24](https://github.com/tutur3u/platform/commit/5512e2414abaa0c78b68cbdd3186a1d4bab861e7))
* **sdk:** bound mixed judge jobs and validate playground exports ([c5efff9](https://github.com/tutur3u/platform/commit/c5efff9427dc36cae6c4212871a335f9cd4bde03))
* **sdk:** defer hosted playground adapter to canonical API ([a18e65a](https://github.com/tutur3u/platform/commit/a18e65a862ab22b664b92f615a9e35d56e123a82))
* **sdk:** fence playground eviction and failed startup ([f208dcb](https://github.com/tutur3u/platform/commit/f208dcbd7a55385f2aa62ed8a822b029d7b5bc8f))
* **sdk:** fence playground lifecycle and keep agent leases alive ([d92e437](https://github.com/tutur3u/platform/commit/d92e437af1b2e2fdefa1036d40a71d1d45be4703))
* **sdk:** probe playground tools with the managed image path ([9571f35](https://github.com/tutur3u/platform/commit/9571f353f277efdddeeb22335a81b4475c2f4461))


### Performance Improvements

* **devboxes:** parallelize bounded execution and retain warm playgrounds ([#5746](https://github.com/tutur3u/platform/issues/5746)) ([efd8ac4](https://github.com/tutur3u/platform/commit/efd8ac44b5c9f8cbf2ab5d64fbe89e1f7afe4f96))
* **devboxes:** parallelize bounded runner execution and retain warm playgrounds ([c31cbf3](https://github.com/tutur3u/platform/commit/c31cbf3a2a7cb5214d75183896791366affdc7e6))

## [0.26.0](https://github.com/tutur3u/platform/compare/sdk-v0.25.0...sdk-v0.26.0) (2026-09-29)


### Features

* **learn:** add resizable coding workspace and execution history ([c7043ff](https://github.com/tutur3u/platform/commit/c7043ff9a30b5d1c49bc44534aa8e2107d5a16ae)) ([#5637](https://github.com/tutur3u/platform/issues/5637)) ([6b82c0c](https://github.com/tutur3u/platform/commit/6b82c0c9daecb7dd7ed9eb0ac9310c02a7895c68))

## [0.25.0](https://github.com/tutur3u/platform/compare/sdk-v0.24.0...sdk-v0.25.0) (2026-09-29)


### Features

* **devbox:** add platform Judge and fleet controls ([#5608](https://github.com/tutur3u/platform/issues/5608)) ([e83b9f2](https://github.com/tutur3u/platform/commit/e83b9f2025eedf7fd63df0a751b70134216c9b0a))
* **devbox:** add sandboxed judge and runner controls ([787bbaa](https://github.com/tutur3u/platform/commit/787bbaa549b400771d34beeebcebc2a110b44c60))
* **devboxes:** route agent control through Cloudflare ([98d4580](https://github.com/tutur3u/platform/commit/98d4580b39308fdd835e1762ebad102fe6ca3f02)) ([#5614](https://github.com/tutur3u/platform/issues/5614)) ([cbd18fa](https://github.com/tutur3u/platform/commit/cbd18fa70ee2d88c8b7e607ab56631c581b723c9))


### Bug Fixes

* **cli:** run Judge doctor without login ([fe344b8](https://github.com/tutur3u/platform/commit/fe344b88a4429300d296b5063baf7b34cd41cb86)) ([#5613](https://github.com/tutur3u/platform/issues/5613)) ([176f96f](https://github.com/tutur3u/platform/commit/176f96fdabfeb37f8930478c1b8d80267c1a8489))
* **devbox:** enforce judge concurrency budgets ([f46ab79](https://github.com/tutur3u/platform/commit/f46ab798e4aae330bc6b2fe7d80de41f0f64715a))
* **devbox:** restrict maintenance and validate judge results ([884bc77](https://github.com/tutur3u/platform/commit/884bc77cb01a85953cd11e85c937db62712ddccf))

## [0.24.0](https://github.com/tutur3u/platform/compare/sdk-v0.23.0...sdk-v0.24.0) (2026-09-29)


### Features

* **devboxes:** route agent control through Cloudflare ([98d4580](https://github.com/tutur3u/platform/commit/98d4580b39308fdd835e1762ebad102fe6ca3f02)) ([#5614](https://github.com/tutur3u/platform/issues/5614)) ([cbd18fa](https://github.com/tutur3u/platform/commit/cbd18fa70ee2d88c8b7e607ab56631c581b723c9))


### Bug Fixes

* **cli:** run Judge doctor without login ([fe344b8](https://github.com/tutur3u/platform/commit/fe344b88a4429300d296b5063baf7b34cd41cb86)) ([#5613](https://github.com/tutur3u/platform/issues/5613)) ([176f96f](https://github.com/tutur3u/platform/commit/176f96fdabfeb37f8930478c1b8d80267c1a8489))

## [0.23.0](https://github.com/tutur3u/platform/compare/sdk-v0.22.2...sdk-v0.23.0) (2026-09-28)


### Features

* **devbox:** add platform Judge and fleet controls ([#5608](https://github.com/tutur3u/platform/issues/5608)) ([e83b9f2](https://github.com/tutur3u/platform/commit/e83b9f2025eedf7fd63df0a751b70134216c9b0a))
* **devbox:** add sandboxed judge and runner controls ([787bbaa](https://github.com/tutur3u/platform/commit/787bbaa549b400771d34beeebcebc2a110b44c60))


### Bug Fixes

* **devbox:** enforce judge concurrency budgets ([f46ab79](https://github.com/tutur3u/platform/commit/f46ab798e4aae330bc6b2fe7d80de41f0f64715a))
* **devbox:** restrict maintenance and validate judge results ([884bc77](https://github.com/tutur3u/platform/commit/884bc77cb01a85953cd11e85c937db62712ddccf))

## [0.22.2](https://github.com/tutur3u/platform/compare/sdk-v0.22.1...sdk-v0.22.2) (2026-09-20)


### Bug Fixes

* **ci:** recover daily release merges with verified promotion ([56fcb8c](https://github.com/tutur3u/platform/commit/56fcb8c18ce3a22d2b7067229e5d8a46afc0db41)) ([#5406](https://github.com/tutur3u/platform/issues/5406)) ([c5abc4f](https://github.com/tutur3u/platform/commit/c5abc4fbd9ce4c6a2bf0b4f830927bb8736dd879))

## [0.22.1](https://github.com/tutur3u/platform/compare/sdk-v0.22.0...sdk-v0.22.1) (2026-09-11)


### Bug Fixes

* **cli:** keep resource launchers valid after package upgrades ([e469641](https://github.com/tutur3u/platform/commit/e46964128af106a251fc2c2d5f61a98f11e4b33a))

## [0.22.0](https://github.com/tutur3u/platform/compare/sdk-v0.21.0...sdk-v0.22.0) (2026-09-11)


### Features

* **cli:** add shared local resource controls ([b34e3fd](https://github.com/tutur3u/platform/commit/b34e3fd0788865fd5310e254c63b6271dd5dd0dc))

## [0.21.0](https://github.com/tutur3u/platform/compare/sdk-v0.20.1...sdk-v0.21.0) (2026-09-07)


### Features

* **cli:** configure external apps and CMS bindings ([c68cf0e](https://github.com/tutur3u/platform/commit/c68cf0e41a361a156d29907feb72b48dc91ae969))

## [0.20.1](https://github.com/tutur3u/platform/compare/sdk-v0.20.0...sdk-v0.20.1) (2026-08-11)


### Bug Fixes

* **cli:** handle browser launch errors ([3bdcbf3](https://github.com/tutur3u/platform/commit/3bdcbf39c2eb2094e662c45eb62f3afecfef3cc9))

## [0.20.0](https://github.com/tutur3u/platform/compare/sdk-v0.19.0...sdk-v0.20.0) (2026-08-04)


### Features

* **chat:** add connected site sync bridge ([05c27f5](https://github.com/tutur3u/platform/commit/05c27f5ac4a545af366097ee2a919ec755970b9b))
* **chat:** add connected site sync bridge ([#5078](https://github.com/tutur3u/platform/issues/5078)) ([3de1a07](https://github.com/tutur3u/platform/commit/3de1a07dfa2fec96982aa0d116e003d0aa3fe47c))


### Bug Fixes

* **chat:** address external bridge review findings ([30533fc](https://github.com/tutur3u/platform/commit/30533fc64093fed4b25279bc0e45d43bdb7a6cde))
* **chat:** complete connected site hardening ([9175456](https://github.com/tutur3u/platform/commit/9175456f68bcdfad20216c7b03a59105fb55f0d5))
* **chat:** harden connected site sync ([70e8785](https://github.com/tutur3u/platform/commit/70e8785967e145a77330272e671ca58dfc38fbee))
* **chat:** harden external bridge boundaries ([2d25202](https://github.com/tutur3u/platform/commit/2d252023e5cfb1c7414ee2ed2d161e7f5de613f8))
* **chat:** harden external bridge synchronization ([63ccf91](https://github.com/tutur3u/platform/commit/63ccf9129ff8e7cf255bef8c74a3e096ab45cb7d))

## [0.19.0](https://github.com/tutur3u/platform/compare/sdk-v0.18.0...sdk-v0.19.0) (2026-07-27)


### Features

* **cms:** add relation bundles and managed assets ([fe5ef8a](https://github.com/tutur3u/platform/commit/fe5ef8a4facaacf12e119a6093535097a836303b))
* **cms:** add relation bundles and managed assets ([#4990](https://github.com/tutur3u/platform/issues/4990)) ([3148aa6](https://github.com/tutur3u/platform/commit/3148aa6292c5a706000e70fc9b05dda6b36502bc))
* **editor:** add localized external project editing ([38cae2c](https://github.com/tutur3u/platform/commit/38cae2c08d0586491c8695b671d46eaef509e693))
* **offline:** own service worker runtime and refresh dependencies ([ae44477](https://github.com/tutur3u/platform/commit/ae44477603c39f0513244514771653287338a89f))


### Bug Fixes

* resolve code quality findings ([63f10b5](https://github.com/tutur3u/platform/commit/63f10b5ec22a4194f48f448ee2b1b088b5da8f08))

## [0.18.0](https://github.com/tutur3u/platform/compare/sdk-v0.17.0...sdk-v0.18.0) (2026-07-27)


### Features

* **cms:** add relation bundles and managed assets ([fe5ef8a](https://github.com/tutur3u/platform/commit/fe5ef8a4facaacf12e119a6093535097a836303b))
* **cms:** add relation bundles and managed assets ([#4990](https://github.com/tutur3u/platform/issues/4990)) ([3148aa6](https://github.com/tutur3u/platform/commit/3148aa6292c5a706000e70fc9b05dda6b36502bc))
* **editor:** add localized external project editing ([38cae2c](https://github.com/tutur3u/platform/commit/38cae2c08d0586491c8695b671d46eaef509e693))
* **offline:** own service worker runtime and refresh dependencies ([ae44477](https://github.com/tutur3u/platform/commit/ae44477603c39f0513244514771653287338a89f))


### Bug Fixes

* resolve code quality findings ([63f10b5](https://github.com/tutur3u/platform/commit/63f10b5ec22a4194f48f448ee2b1b088b5da8f08))

## [0.17.0](https://github.com/tutur3u/platform/compare/sdk-v0.16.0...sdk-v0.17.0) (2026-07-27)


### Features

* **editor:** add localized external project editing ([38cae2c](https://github.com/tutur3u/platform/commit/38cae2c08d0586491c8695b671d46eaef509e693))

## [0.16.0](https://github.com/tutur3u/platform/compare/sdk-v0.15.1...sdk-v0.16.0) (2026-07-25)


### Features

* **offline:** own service worker runtime and refresh dependencies ([ae44477](https://github.com/tutur3u/platform/commit/ae44477603c39f0513244514771653287338a89f))

## [0.15.1](https://github.com/tutur3u/platform/compare/sdk-v0.15.0...sdk-v0.15.1) (2026-07-21)


### Bug Fixes

* resolve code quality findings ([63f10b5](https://github.com/tutur3u/platform/commit/63f10b5ec22a4194f48f448ee2b1b088b5da8f08))

## [0.15.0](https://github.com/tutur3u/platform/compare/sdk-v0.14.0...sdk-v0.15.0) (2026-07-18)


### Features

* **cms:** add relation bundles and managed assets ([fe5ef8a](https://github.com/tutur3u/platform/commit/fe5ef8a4facaacf12e119a6093535097a836303b))
* **cms:** add relation bundles and managed assets ([#4990](https://github.com/tutur3u/platform/issues/4990)) ([3148aa6](https://github.com/tutur3u/platform/commit/3148aa6292c5a706000e70fc9b05dda6b36502bc))

## [0.14.0](https://github.com/tutur3u/platform/compare/sdk-v0.13.2...sdk-v0.14.0) (2026-07-11)


### Features

* **cli:** add task search ([b8ec86f](https://github.com/tutur3u/platform/commit/b8ec86ffd7bf401d32ac29f7c4db0ee60565b717))
* **sdk:** add external project operator commands ([729ab49](https://github.com/tutur3u/platform/commit/729ab4996b6e7e97efdecae72077986b8a6dcbce))
* **tasks:** add task templates ([8d0700a](https://github.com/tutur3u/platform/commit/8d0700ad255c7b5874bfa065575df6b1cde34063))


### Bug Fixes

* **cli:** preserve markdown tables in task descriptions ([9faf8ba](https://github.com/tutur3u/platform/commit/9faf8ba44b92565a9dfc2949c496654fc1fea9b3))
* **cli:** route finance and calendar APIs to app hosts ([aa5c932](https://github.com/tutur3u/platform/commit/aa5c932871bf6a08f8031884eeaf90ddddd3ba33))
* **external-apps:** allow signed asset uploads ([0d83b3b](https://github.com/tutur3u/platform/commit/0d83b3b50b235faf5894539a18c955ad0432e0b3))
* **tasks:** support personal external task moves ([83cee1f](https://github.com/tutur3u/platform/commit/83cee1ffaefe74c22e779268cdcdd8973280eaa0))
* **tasks:** support personal external terminal defaults ([50434cb](https://github.com/tutur3u/platform/commit/50434cb9849a65dd8c77f6b030b27a4bd76125e4))

## [0.13.2](https://github.com/tutur3u/platform/compare/sdk-v0.13.1...sdk-v0.13.2) (2026-07-11)


### Bug Fixes

* **tasks:** support personal external terminal defaults ([50434cb](https://github.com/tutur3u/platform/commit/50434cb9849a65dd8c77f6b030b27a4bd76125e4))

## [0.13.1](https://github.com/tutur3u/platform/compare/sdk-v0.13.0...sdk-v0.13.1) (2026-07-06)


### Bug Fixes

* **cli:** route finance and calendar APIs to app hosts ([aa5c932](https://github.com/tutur3u/platform/commit/aa5c932871bf6a08f8031884eeaf90ddddd3ba33))
* **tasks:** support personal external task moves ([83cee1f](https://github.com/tutur3u/platform/commit/83cee1ffaefe74c22e779268cdcdd8973280eaa0))

## [0.13.0](https://github.com/tutur3u/platform/compare/sdk-v0.12.1...sdk-v0.13.0) (2026-07-03)


### Features

* **sdk:** add external project operator commands ([729ab49](https://github.com/tutur3u/platform/commit/729ab4996b6e7e97efdecae72077986b8a6dcbce))

## [0.12.1](https://github.com/tutur3u/platform/compare/sdk-v0.12.0...sdk-v0.12.1) (2026-07-02)


### Bug Fixes

* **cli:** preserve markdown tables in task descriptions ([9faf8ba](https://github.com/tutur3u/platform/commit/9faf8ba44b92565a9dfc2949c496654fc1fea9b3))

## [0.12.0](https://github.com/tutur3u/platform/compare/sdk-v0.11.0...sdk-v0.12.0) (2026-06-29)


### Features

* **cli:** add task search ([b8ec86f](https://github.com/tutur3u/platform/commit/b8ec86ffd7bf401d32ac29f7c4db0ee60565b717))
* **tasks:** add task templates ([8d0700a](https://github.com/tutur3u/platform/commit/8d0700ad255c7b5874bfa065575df6b1cde34063))


### Bug Fixes

* **external-apps:** allow signed asset uploads ([0d83b3b](https://github.com/tutur3u/platform/commit/0d83b3b50b235faf5894539a18c955ad0432e0b3))

## [0.11.0](https://github.com/tutur3u/platform/compare/sdk-v0.10.1...sdk-v0.11.0) (2026-06-26)


### Features

* **cli:** support task description editing ([c72390b](https://github.com/tutur3u/platform/commit/c72390b909054af596ccbed8af6ded9f266dfdd4))
* **cms:** integrate exocorpse external project ([c07081b](https://github.com/tutur3u/platform/commit/c07081b0bd98379eac97c3258b483ad8e39c9b39))
* **epm:** batch external project entry mutations ([59dc436](https://github.com/tutur3u/platform/commit/59dc436c5b7485a5aaf9b82a445dc0bacd2cb1bc))

## [0.10.1](https://github.com/tutur3u/platform/compare/sdk-v0.10.0...sdk-v0.10.1) (2026-06-17)


### Bug Fixes

* **cli:** escape table control characters ([73b7c58](https://github.com/tutur3u/platform/commit/73b7c58b7d9c1168ba1ae7651131045726ce082e))
* **cli:** escape whoami metadata ([6227dd0](https://github.com/tutur3u/platform/commit/6227dd07b7399347d75a7760acfedfbae53cb214))

## [0.10.0](https://github.com/tutur3u/platform/compare/sdk-v0.9.0...sdk-v0.10.0) (2026-06-11)


### Features

* **cli:** add calendar commands ([b916c1a](https://github.com/tutur3u/platform/commit/b916c1a0eeecfae961292466de0e9b37b9512b69))
* **cli:** add finance wallet checkpoints ([4f77821](https://github.com/tutur3u/platform/commit/4f778210e753f6241a52528c64a9cb0756fb20dc))


### Bug Fixes

* **sdk:** respect timezone for finance dates ([ad5e725](https://github.com/tutur3u/platform/commit/ad5e72533f45dc2ebf3bab451bc3b98f3a68d8ef))

## [0.9.0](https://github.com/tutur3u/platform/compare/sdk-v0.8.0...sdk-v0.9.0) (2026-06-11)


### Features

* **finance:** add CLI tag CRUD ([bc60f8e](https://github.com/tutur3u/platform/commit/bc60f8eb1af2fe650a28ef44ec33466a4ce831de))

## [0.8.0](https://github.com/tutur3u/platform/compare/sdk-v0.7.0...sdk-v0.8.0) (2026-06-10)


### Features

* **devbox:** add runner service repair command ([c4ea7a1](https://github.com/tutur3u/platform/commit/c4ea7a13d5d9f3b07f98cb7de3c5612f599690fb))


### Bug Fixes

* **devbox:** export runner token in service wrapper ([c0f0cb9](https://github.com/tutur3u/platform/commit/c0f0cb9184eaacef1e37ab540d330d6f7b4f6c62))

## [0.7.0](https://github.com/tutur3u/platform/compare/sdk-v0.6.1...sdk-v0.7.0) (2026-06-10)


### Features

* **cli:** add host switching and finance transfers ([6c732c1](https://github.com/tutur3u/platform/commit/6c732c13fae9173e97cadb0b4534f37d42908a92))
* **devbox:** add infrastructure control panel ([5bfbbd0](https://github.com/tutur3u/platform/commit/5bfbbd025c8482d5ef8218d35599a9d223b5b214))
* **devbox:** add runner setup and tunnel workflows ([27c55d5](https://github.com/tutur3u/platform/commit/27c55d55899c89a7584ab7c3249c9d9a61b6a0b9))
* **devbox:** add runner shutdown and observability ([ebcae14](https://github.com/tutur3u/platform/commit/ebcae148dd4109e6a2f18f089de730dcd8d4f30e))


### Bug Fixes

* **ci:** auto-recover package release dependencies ([40b2539](https://github.com/tutur3u/platform/commit/40b25390c903194a3c85cc627c737a4acd0d6fa9))
* **devbox:** keep setup prompt tests deterministic in ci ([d65cbf4](https://github.com/tutur3u/platform/commit/d65cbf48fe3d99e617ba165f7f25d1e3085e2733))

## [0.6.1](https://github.com/tutur3u/platform/compare/sdk-v0.6.0...sdk-v0.6.1) (2026-06-09)


### Bug Fixes

* **ci:** recover releases and package tsgo builds ([d82b846](https://github.com/tutur3u/platform/commit/d82b846c6232d9fb72b7d2aa808020bc24292a19))

## [0.6.0](https://github.com/tutur3u/platform/compare/sdk-v0.5.0...sdk-v0.6.0) (2026-06-08)


### Features

* **devbox:** bootstrap platform checkout setup ([84dbff7](https://github.com/tutur3u/platform/commit/84dbff7bac9a4b2848fc6028348fbf429c7f0896))
* **devbox:** execute claimed runner jobs ([2d99e6c](https://github.com/tutur3u/platform/commit/2d99e6cb6b275f7ddf423a021cb1cfcb1d944235))


### Bug Fixes

* **ci:** stabilize package release workflows ([d6243c2](https://github.com/tutur3u/platform/commit/d6243c2d7ee7ae599d9f17fba4be9f9cc71a1722))
* **devbox:** accept CLI app-session auth ([2e1080e](https://github.com/tutur3u/platform/commit/2e1080e34285399f083a6b8c17a9ee73cb8ecd5f))

## [0.5.0](https://github.com/tutur3u/platform/compare/sdk-v0.4.9...sdk-v0.5.0) (2026-06-03)


### Features

* **devbox:** add remote devbox foundation ([88f81d2](https://github.com/tutur3u/platform/commit/88f81d2a369ba80a3ee601122ca10d9031b63b87))


### Bug Fixes

* **devbox:** honor forwarded CLI flags ([bf999fb](https://github.com/tutur3u/platform/commit/bf999fbedb7c2ca88cf6db12f72193a17b63c546))
* **sdk:** escape cli selector text ([a48e4c5](https://github.com/tutur3u/platform/commit/a48e4c540d9e5474ea40bcb80610285340154cbc))
* **sdk:** keep cli bearer tokens same-origin ([96b8757](https://github.com/tutur3u/platform/commit/96b8757097a75e8f2f0421008c38dc07d81393ea))
* **storage:** mediate external project asset uploads ([e653210](https://github.com/tutur3u/platform/commit/e6532109fc20d54f2df1c11cd2412af6ca1dc185))
