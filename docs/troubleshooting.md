# Troubleshooting

Start with the log. Run `kothai logs`, or open the deploy log on Railway or Render.

## It asks for a setup link

Nobody has created an account yet. The link is at the end of the log. Open it to choose your email and password. If the link doesn't work, look for a newer one, because a restart can change it. After five wrong tries, wait 15 minutes or restart Kothai.

## I forgot my password

Run `kothai reset-password` and open the link it prints. On Railway or Render, set the variable `KOTHAI_RESET_PASSWORD` to `1` and redeploy. The link is in the log. Remove the variable afterwards.

If someone you invited forgot theirs, add their email: `docker exec kothai node apps/server/cli.ts reset-password anna@example.com`. Without a shell, remove them in **Settings → People** and invite them again. Their chats are deleted, but what they saved stays.

## On Railway, the library is empty after an update

Your saves are still there, in a folder Kothai no longer looks in. Set the variable `KOTHAI_HOME` to `/app/data` on the service and deploy again.

## Kothai can't find Ollama

Check that Ollama is running on the same computer. On Linux it must also accept connections from Docker, so start it with `OLLAMA_HOST=0.0.0.0`. If Ollama is somewhere else, enter its address in **Settings → AI → Advanced**. Don't use `localhost` there, because inside Docker that means the container.

## Ask says "Keyword search only"

Your AI service can't search by meaning. Claude can't, for one. Choose **Add a service** beside **Search by meaning** in **Settings → AI**.

If it says "Indexing your library" instead, there is nothing to set up. Ask searches by meaning once that is done.

## Instagram or TikTok posts stop being read

Those sites change often. Run `kothai update`, then try the post again.

## Search doesn't find part of a word

Search matches whole words, except the last one, which can be just the start of a word. "book" finds "bookshelf" but not "Facebook". It ignores symbols, so "C++" is searched as "c".

## The port is already in use

Install on another one. `--replace` clears away the attempt that failed and leaves your library alone.

```bash
curl -fsSL https://getkothai.com/install.sh | sh -s -- --port 8080 --replace
```
