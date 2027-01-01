# Changelog

## [0.9.0](https://github.com/IbrahimTareq/kothai/compare/app-v0.8.0...app-v0.9.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* **accounts:** every device signs in once, including installs that had no password. Scripts that sent no token need a key; /api/v1/capture-token is now /api/v1/keys; signing in takes { email, password }.
* **api:** /api/save is POST /api/v1/items with { url }, not { text }.
* running from source needs Node 24.15 or newer, and the server starts with node apps/server/index.ts.

### Features

* a button that opens Instagram, X or YouTube shows its icon ([f28a2ca](https://github.com/IbrahimTareq/kothai/commit/f28a2cab504bc836baac4c44ce3bcfc15e168b15))
* a PDF may be 200 MB, as a recording may ([8706a27](https://github.com/IbrahimTareq/kothai/commit/8706a2784abdb44bd32565e9cd2237858e8c0f0c))
* **accounts:** email sign-in and named keys replace the password and capture token ([aabeabe](https://github.com/IbrahimTareq/kothai/commit/aabeabed55b92446be438b092751acf2c81a83be))
* **api:** items, spaces, chats and files under /api/v1, the board by cursor ([85ddea4](https://github.com/IbrahimTareq/kothai/commit/85ddea442992a666d46175e868b4c559956abee5))
* **api:** save notes, images and PDFs through POST /items ([b3e2f6b](https://github.com/IbrahimTareq/kothai/commit/b3e2f6bedf2ea49c8d01f4d41a6aedd023dec11d))
* **ask:** asked to see saves, show them ([0625f2f](https://github.com/IbrahimTareq/kothai/commit/0625f2fbb2a0b009f7feedb514967b9ea7ab303f))
* drop the Tailscale setup ([a5fb988](https://github.com/IbrahimTareq/kothai/commit/a5fb988f93fe288873bd4f4757458c93ca68be3a))
* filter by date and tag, act on several cards, and say what is loading ([b7bfa8d](https://github.com/IbrahimTareq/kothai/commit/b7bfa8da4a4d4b951263708605802a2baa4d7899))
* let Ask file saves in spaces, tag them, and gather for a goal ([01c3324](https://github.com/IbrahimTareq/kothai/commit/01c3324fb1c9e392543504cbf3d2a7b85d35ed9d))
* **mobile:** + stands raised in a curved dip in the tab bar ([b968f1b](https://github.com/IbrahimTareq/kothai/commit/b968f1be2443d365816d4f51ae7450b2a4dcdc51))
* **mobile:** a calmer answer, and Kothai is thinking ([f00782c](https://github.com/IbrahimTareq/kothai/commit/f00782c97093c809de663b3b98a8fca3c1da6ccd))
* **mobile:** a calmer card, and links read from pictures ([8b290a8](https://github.com/IbrahimTareq/kothai/commit/8b290a866cec8673efbd999d1865b334e88d84f2))
* **mobile:** a citation opens the passage it came from ([18acf97](https://github.com/IbrahimTareq/kothai/commit/18acf978a37232e1f88787a8ecbed35e7d5674df))
* **mobile:** a clear button to delete everything in the trash ([719f0b6](https://github.com/IbrahimTareq/kothai/commit/719f0b609569f085b7b17cbce6dfbd3a69f2d9b1))
* **mobile:** a declutter tab, and adding from a floating button ([1738f8e](https://github.com/IbrahimTareq/kothai/commit/1738f8e69bd84810614ec110995977df2c58e556))
* **mobile:** a share extension that saves inside the sheet, and Connect and Home ([f33a4b7](https://github.com/IbrahimTareq/kothai/commit/f33a4b762f3c033668affbce0d55a7521fed7d54))
* **mobile:** connect by scanning a code ([e7611c1](https://github.com/IbrahimTareq/kothai/commit/e7611c1dc39ec5e50f41f481a0664ecd36edd8d6))
* **mobile:** declutter by swiping ([59eca60](https://github.com/IbrahimTareq/kothai/commit/59eca60c4356bf4116627a503326e6100bdcccea))
* **mobile:** expo prototype app with server settings ([7196f1b](https://github.com/IbrahimTareq/kothai/commit/7196f1bf9c28297545dcf4517d6e52cf271fdc7c))
* **mobile:** key points, PDF text and your highlights ([41a27e0](https://github.com/IbrahimTareq/kothai/commit/41a27e00bd12c6e58d0885dd37bea17f965a00ef))
* **mobile:** one sheet to add anything, and filters behind a glyph ([b3e28c1](https://github.com/IbrahimTareq/kothai/commit/b3e28c170e69576ee50470875506f1cef62a7e58))
* **mobile:** one version number, and why it asks for the home network ([befd04e](https://github.com/IbrahimTareq/kothai/commit/befd04ef97d7cae76804b4d59d8e0d5fb75fff21))
* **mobile:** play a YouTube video in the opened card ([028f8a4](https://github.com/IbrahimTareq/kothai/commit/028f8a4759bc2a317b7076b1d7e6f779d4837b20))
* **mobile:** read a connect code and swap it for a key ([8485bf2](https://github.com/IbrahimTareq/kothai/commit/8485bf2be737f9741ce625b97461f3752392eb57))
* **mobile:** receive shared links and save them through /api/v1/save ([f5dce3e](https://github.com/IbrahimTareq/kothai/commit/f5dce3e3052d58e26cfa793d8372c811ba3fa838))
* **mobile:** releases built by Expo, with an APK on GitHub ([7c3f9f0](https://github.com/IbrahimTareq/kothai/commit/7c3f9f0e947eba61a998d68a22237e8c6830d5c8))
* **mobile:** sample library for screenshots and reviewers ([85e288c](https://github.com/IbrahimTareq/kothai/commit/85e288c3492a19955246635582ff4e7877f45e70))
* **mobile:** say how a big import is going ([8beef5b](https://github.com/IbrahimTareq/kothai/commit/8beef5b9b15995a9b9882fca3be159695abab488))
* **mobile:** show what is similar in meaning below exact matches ([dc28286](https://github.com/IbrahimTareq/kothai/commit/dc28286ad6f21015e8dbdd36033cca9296c67a26))
* **mobile:** someone invited to a library sees only the settings they can use ([c386df1](https://github.com/IbrahimTareq/kothai/commit/c386df1497ae67bac3b76e179e36aedb85d40fcd))
* **mobile:** sort my saves into spaces ([e345e7c](https://github.com/IbrahimTareq/kothai/commit/e345e7c61a682914c8e7e63f233f7be6fee88a00))
* **mobile:** spaces are pockets, and a sort deals saves into them ([a81976f](https://github.com/IbrahimTareq/kothai/commit/a81976f043e3546f5047b000086311b989794c6d))
* **mobile:** speak a note or a question, and a moment when something is saved ([8b685fe](https://github.com/IbrahimTareq/kothai/commit/8b685fec4cbe78853085f5aaf1ce694d9d556a2d))
* **mobile:** stream ask through expo/fetch; prototype findings ([1ec8d87](https://github.com/IbrahimTareq/kothai/commit/1ec8d87fcfc0a632568714ff4d8937591db32fdf))
* **mobile:** swipe sideways between tabs, and between opened saves ([1719f94](https://github.com/IbrahimTareq/kothai/commit/1719f94f742246478d30480e9dd36aa282692173))
* **mobile:** the share core — what a share becomes, the outbox, the request ([a5b69b6](https://github.com/IbrahimTareq/kothai/commit/a5b69b6cf924d0a10675d017c519a1546a2dccd4))
* **mobile:** the web's settings on the phone, with your instance on top ([02275fd](https://github.com/IbrahimTareq/kothai/commit/02275fd0035e504c41ffecdd47102413690f56d7))
* **mobile:** the whole library on Android and iPhone ([40dc794](https://github.com/IbrahimTareq/kothai/commit/40dc794b8acc39e747b5c46a0ce7f73dec6f0038))
* **mobile:** transcripts, a player, and ask about this ([9cc4178](https://github.com/IbrahimTareq/kothai/commit/9cc417877ace8d42eef9f2f57c251726f10411ed))
* old saves read themselves, TikTok plays, and a pull reads a card afresh ([92d3dc1](https://github.com/IbrahimTareq/kothai/commit/92d3dc1f5f17db6c8311f4babd241b0d2ae81b4c))
* one spelling for a tag, and three on a card ([daa2716](https://github.com/IbrahimTareq/kothai/commit/daa271693d6871303287c4653b76b7d05241ec6b))
* **podcasts:** episodes and audio files become transcripts ([a2064e9](https://github.com/IbrahimTareq/kothai/commit/a2064e99aa013e420b076b97340dbfc870695199))
* read PDFs whose pages are pictures ([db33a8c](https://github.com/IbrahimTareq/kothai/commit/db33a8c2b4bfcef0d4ed3b10e1a7ca806dc33b44))
* search only the old saves that look to name something, and say more of a film ([1ae2fd1](https://github.com/IbrahimTareq/kothai/commit/1ae2fd106709b0d8bdb603b896bff0409d477cde))
* turn a picture PDF's pages with a swipe, and read them sooner ([997bd50](https://github.com/IbrahimTareq/kothai/commit/997bd50f282945c69bce164088ec670ecef7b426))
* **web,mobile:** the gist sits under your note where you open a save ([abe315e](https://github.com/IbrahimTareq/kothai/commit/abe315e273d20f63627c3f822cf68cf4fa3151fb))
* what a save names on its card, and three old saves a week ([6115f28](https://github.com/IbrahimTareq/kothai/commit/6115f28fe452362851366d4147d076ec7a9dabe1))
* **youtube:** the whole transcript, with its times ([580d890](https://github.com/IbrahimTareq/kothai/commit/580d89038bccfd908861002536dfcb9170563a93))


### Bug Fixes

* **listen:** the findings of the final review ([cb99e7a](https://github.com/IbrahimTareq/kothai/commit/cb99e7a3674396e8c9edc1e8be8443b5bea8bb07))
* **mobile:** a card's pull is a little shorter ([a3c6d35](https://github.com/IbrahimTareq/kothai/commit/a3c6d35b1a17b18d0add8f265d2d11056a42b843))
* **mobile:** a cited passage is scrolled to once, and similar cards keep their edits ([471a2f0](https://github.com/IbrahimTareq/kothai/commit/471a2f0d55c8dcd9ba290fac54be8f451570140c))
* **mobile:** a connection that was left behind changes nothing ([fee88c5](https://github.com/IbrahimTareq/kothai/commit/fee88c524682347a26be5a35817d85e78a083b9e))
* **mobile:** a failed add keeps the share; JPEG conversion leaves PDFs and its input alone ([1a65e7d](https://github.com/IbrahimTareq/kothai/commit/1a65e7d1daf49dfbd20fd3eedbdb383adcb50191))
* **mobile:** a list item no longer takes its page's passages ([1ef0331](https://github.com/IbrahimTareq/kothai/commit/1ef03315f226d97ba03b49d8666c3c097fa6a849))
* **mobile:** a lost answer never leaves a save where the person did not put it ([888d085](https://github.com/IbrahimTareq/kothai/commit/888d085efa7dd7c619584f22de3828695f8e1f57))
* **mobile:** a PDF or recording saved from the add sheet leaves no copy behind ([a75604f](https://github.com/IbrahimTareq/kothai/commit/a75604f8a6ab28b25d63f9ee41473346ade0cfaa))
* **mobile:** a photo from iPhone converts downsampled to 4096 px, inside the extension's memory ([f70fcdb](https://github.com/IbrahimTareq/kothai/commit/f70fcdb6dae7a0e93d460d46177d30e501cdf222))
* **mobile:** a rerun release finishes, and each key reaches only its job ([f676a0d](https://github.com/IbrahimTareq/kothai/commit/f676a0d43d0feac230c3607e520c31d5ee74b950))
* **mobile:** a save restored on the web returns to an open list ([113aaa4](https://github.com/IbrahimTareq/kothai/commit/113aaa4e0296415da684275d53be41ec0bd5fd3a))
* **mobile:** a server one release behind still works ([68e4358](https://github.com/IbrahimTareq/kothai/commit/68e4358cd56c126f0447a3003cc110830586ad23))
* **mobile:** a server that never answers, and what a phone keeps of the last one ([c7d7b5a](https://github.com/IbrahimTareq/kothai/commit/c7d7b5a7d5c56e9b2664f1fd015499bb3f74b476))
* **mobile:** a tall picture or video fills the width of its screen ([f2cfe3a](https://github.com/IbrahimTareq/kothai/commit/f2cfe3a0d2b5f1a2fad09a2cc768462f64f71231))
* **mobile:** abort a superseded ask stream and label non-2xx answers as errors ([0e08547](https://github.com/IbrahimTareq/kothai/commit/0e0854772798c5c60d1444b44f24204f45187e79))
* **mobile:** do not say twice that a card is being read again ([665ae79](https://github.com/IbrahimTareq/kothai/commit/665ae79656eb8abd0f3fdf44f1f8edffd541787d))
* **mobile:** failed edits keep their text, saves keep to their server ([e27aaaf](https://github.com/IbrahimTareq/kothai/commit/e27aaaf31209cbc238dbb36826db55093548aafd))
* **mobile:** no copy of a library stays after Disconnect ([6101597](https://github.com/IbrahimTareq/kothai/commit/61015975bb79981a4d698006d9317bbbb41d9961))
* **mobile:** on Android a backup is saved straight to Downloads ([2d67163](https://github.com/IbrahimTareq/kothai/commit/2d671635085ef19384bc388a778fe9867d48a9a0))
* **mobile:** only save http(s) shared links and strip prose punctuation ([31a0e4f](https://github.com/IbrahimTareq/kothai/commit/31a0e4f087b53b0cdc2885b054d796a7a61702ce))
* **mobile:** pull a card further before it is read again ([277c7e7](https://github.com/IbrahimTareq/kothai/commit/277c7e7c155f8924ffd631bc76c9b4ce4e1d7b69))
* **mobile:** queued files are found from the outbox root, not a stored path ([e80e62a](https://github.com/IbrahimTareq/kothai/commit/e80e62a7055b624d09ecdc533cb703fd73956c53))
* **mobile:** say when a swipe may not have been undone ([ffbad20](https://github.com/IbrahimTareq/kothai/commit/ffbad208b463fbdbdf24b34aa8209dda6d2a49f2))
* **mobile:** the app finishes the share sheet's uploads instead of sending them again ([15a75bd](https://github.com/IbrahimTareq/kothai/commit/15a75bd7e674db7499d299a35dc8913169a17f90))
* **mobile:** the app lets go of the share sheet's session after a wake ([d87afa9](https://github.com/IbrahimTareq/kothai/commit/d87afa9abf50e499db84929b67ff96ff7bc26f6c))
* **mobile:** the app says "your Kothai instance" ([bfb4fe7](https://github.com/IbrahimTareq/kothai/commit/bfb4fe72be5294001213d1ab517fcffe497168c4))
* **mobile:** the review reset sends its password only over https ([adb7e2a](https://github.com/IbrahimTareq/kothai/commit/adb7e2a0d53b4b7f7bc62eede752a2526481aba9))
* **mobile:** the share extension says why it reads file dates, and Expo knows the app ([2a4f5d2](https://github.com/IbrahimTareq/kothai/commit/2a4f5d27888d8175bd00f702e73b5bb90b9311b1))
* **mobile:** the share sheet sends to http LAN addresses, as the app does ([a974866](https://github.com/IbrahimTareq/kothai/commit/a9748660084859189bf57466dce2140b73aa946a))
* **mobile:** the sheet says what it couldn't read, and reads text and URLs handed over as data ([79d2b37](https://github.com/IbrahimTareq/kothai/commit/79d2b3714d8e2455551ac5f3e830b87cb966eb66))
* **mobile:** treat a 200 that is not an info shape as not a kothai server ([5b96001](https://github.com/IbrahimTareq/kothai/commit/5b96001c1590f817dd6ae56273fd4b93509b467f))
* **reading:** a highlight lists the words seen, not half a link ([64e7a87](https://github.com/IbrahimTareq/kothai/commit/64e7a8721f8cdcbca3328ed76ba8a792b68c6bc4))
* **reading:** the final review's highlight and key-point findings ([f250957](https://github.com/IbrahimTareq/kothai/commit/f2509573039795c4febbeef0a09e690d8af7c08c))
* sort what arrives during a press, and undo all that one did ([2606201](https://github.com/IbrahimTareq/kothai/commit/2606201aef7779d68bb43860f761faaa32dd03d9))


### Build System

* move server and client under apps/, and run on Node 24 ([98b8979](https://github.com/IbrahimTareq/kothai/commit/98b89792734896d141fad17b30391058f27339d4))
