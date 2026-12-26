# What is Kothai?

Kothai is a self-hosted link manager. You drop in links, and it stores everything locally in a single SQLite file. It classifies your links automatically and finds them by any words in them, from the title to the end of the article. Ask it a question and it pulls up the relevant cards from your collection to answer, by meaning as well as by words. One container, no cloud account, runs on your own hardware.

The AI part is optional. Turn it on and Kothai will extract metadata from links, describe their thumbnails, tag them by topic and embed everything so Ask can search by meaning. Models run on any OpenAI-compatible endpoint: a hosted one, or Ollama on your own hardware. Or turn AI off entirely and use it as a fast, private bookmark manager. Your data stays on your machine unless you point inference at a hosted endpoint.

In case you're wondering, Kothai is Bengali for "where". It's the question you end up asking when you're trying to find something, which is the problem this is built around.

## Features

- **Two-phase saving.** A card appears the moment you hit Enter. Models catch up in the background.
- **Search everything.** Every word has to match, in any order, anywhere in the item. The last one matches as you type. Paste a link to find the card saved for it.
- **Ask your archive.** Finds by meaning and by words, reads the part of an article that fits, cited answers, no hallucination beyond your data.
- **Links turn into cards.** Metadata, video transcripts, and full article text get fetched and indexed.
- **Listen and watch.** Podcasts and YouTube videos come with everything said in them. Press a line to play from there, or ask about that one save.
- **What a save names, listed.** Places open in Google Maps, recipes unfold, and films, books and products are named on the card. Needs a model.
- **Spaces.** Collections with optional tag rules and a freeform canvas view. **Sort my saves** makes them for you.
- **Declutter.** Old saves you never open, a pile at a time.
- **Worth another look.** Three old saves a week, brought back because they are like something you just saved.
- **Swappable models.** Four roles (language, embedding, vision, speech), each on its own endpoint if you like, all changeable live.
- **Runs on modest hardware.** About 300 MB of RAM, since inference happens on the endpoint. A Raspberry Pi 5 is plenty.
- **Your data stays yours.** One SQLite file, JSON export in a click, hot backups with no downtime.

## Listening and watching

Save a YouTube video or a podcast episode, from Apple Podcasts or the show's own page, or upload an audio file (MP3, M4A, WAV or OGG, up to 200 MB). Open it and you find a summary, the key points and the whole transcript, with the time beside each paragraph. Press a time to play from there. On the phone, an episode goes on playing with the screen off.

**Ask can tidy up too.** Tell it "put my recipes in a space", "tag these work" or "sort my travel saves into spaces" and it does, says what it did, and undoes it in one tap. Tell it what you are working on and it brings back the saves that would help, though they never mention it.

**Ask about this**, on any save with text, answers from that save alone. Each answer cites the passages it came from, and pressing one takes you to that moment. Your past chats about a save are kept with it.

A YouTube video's own captions cost nothing. Podcasts, audio files and videos without captions need a [speech model](models.md), at about $0.27 an hour with OpenAI. Anything over two hours waits until you press **Transcribe**, which shows what it will cost first, and at most the first four hours are kept. Spotify doesn't let other apps read its episodes: share those from Apple Podcasts or the show's site instead.

## Sorting into spaces

**Sort my saves**, on the Spaces page, reads the titles and summaries of everything you saved, picks 8 to 15 spaces and puts each save in one or two of them. What clearly fits none is left alone. It takes about a minute for 2,000 saves, needs a language model and at least 50 saves, and **Undo** puts it all back.

New saves then go in by themselves. That is **Kothai adds to this**, a switch in each space's menu: on for the spaces it made, off for yours. It goes by the space's name and description, so change those to change what lands there. What you take out stays out.

Press it again whenever you like. The spaces you have stay as they are, and it adds only what is missing.

## Decluttering, and the trash

**Declutter**, in the sidebar, deals you up to 20 old saves of one topic. Tap the ones worth keeping and press the button: the rest go to the trash, and the next pile comes up. **Undo** takes back the whole pile. On a phone's browser, the way in is at the top of Everything.

A save is old when you saved it over six months ago and have not opened it in the last six. One with a highlight or a note of yours, or in a space you fill by hand, is never offered, and one you keep is not offered again for a year.

Everything you delete goes to the trash, from a pile or anywhere else. **Settings → Trash** lists it, and puts back what you want back. After 30 days it is deleted for good.

## Worth another look

Above **Everything** on the web, and where a **Declutter** pile ends on the phone, up to three old saves come back each week, each with the recent save it is like. They are ones you saved over six months ago and have not opened since. If too few fit, some may be from the last few months.

They are matched by the tags they share with your newest saves, so no AI is asked and nothing is sent anywhere. The same three stay until Monday, and none returns for a year. **Hide** puts the row away until Monday, on every device. A library of 30 saves or fewer has no row yet.
