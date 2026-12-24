# The sample library

`sample-library.tar.gz` is an ordinary Kothai backup: 27 items in four spaces. The
App Store and Play reviewers see it, and the store screenshots are taken from it.
Nothing in it is from a real person's library.

The notes, the words under the pictures and links, the tags, the spaces and
*Kitchen garden sowing calendar* (the PDF) are ours.

## Pictures

Made smaller, and some cropped to the edge of the work.

| Picture | Author | Source | Licence |
|---|---|---|---|
| Sudden Shower over Shin-Ōhashi Bridge and Atake, 1857 | Utagawa Hiroshige | [Cleveland Museum of Art](https://clevelandart.org/art/1921.318) | CC0 |
| Evening Snow at Kambara, 1833 | Utagawa Hiroshige | [Cleveland Museum of Art](https://clevelandart.org/art/1985.317) | CC0 |
| Rain Below the Mountain, early 1830s | Katsushika Hokusai | [Cleveland Museum of Art](https://clevelandart.org/art/1940.1002) | CC0 |
| Irises, 1700s | Watanabe Shikō | [Cleveland Museum of Art](https://clevelandart.org/art/1954.603) | CC0 |
| Strawberry Thief, designed 1883, printed about 1936 | William Morris | [Cleveland Museum of Art](https://clevelandart.org/art/1937.696) | CC0 |
| Scolopendrium Vulgare, 1852–54 | Anna Atkins | [Cleveland Museum of Art](https://clevelandart.org/art/1995.26) | CC0 |
| Pasture Rose, 1817–24 | Pierre-Joseph Redouté | [Cleveland Museum of Art](https://clevelandart.org/art/1959.15) | CC0 |
| Study of a Tulip, about 1645 | Pieter Holsteyn II | [Cleveland Museum of Art](https://clevelandart.org/art/2019.5) | CC0 |
| Strandgade, Sunshine, about 1906 | Vilhelm Hammershøi | [Cleveland Museum of Art](https://clevelandart.org/art/2023.38) | CC0 |
| Photographie Lunaire, 1896 | Maurice Loewy and Pierre Henri Puiseux | [Cleveland Museum of Art](https://clevelandart.org/art/2011.172) | CC0 |
| "Cosmic Cliffs" in the Carina Nebula | NASA, ESA, CSA, STScI | [NASA, `carina_nebula`](https://images.nasa.gov/details/carina_nebula) | NASA's terms, below |
| A Splendor Seldom Seen (Saturn) | NASA/JPL-Caltech/Space Science Institute | [NASA, `PIA14934`](https://images.nasa.gov/details/PIA14934) | NASA's terms, below |

## Links

Kothai keeps a page's text, and its pictures where it has any, so these are chosen
for that text being free to copy.

| Page | What is kept | Licence |
|---|---|---|
| [Walden, "Solitude"](https://standardebooks.org/ebooks/henry-david-thoreau/walden/text/solitude), Henry David Thoreau, 1854 | Text | Public domain; Standard Ebooks' edition is CC0 |
| [The Book of Tea, "Flowers"](https://standardebooks.org/ebooks/okakura-kakuzo/the-book-of-tea/text/chapter-6), Okakura Kakuzō, 1906 | Text | As above |
| [Elizabeth and Her German Garden, "May 7th"](https://standardebooks.org/ebooks/elizabeth-von-arnim/elizabeth-and-her-german-garden/text/chapter-1), Elizabeth von Arnim, 1898 | Text, two lines of music | As above |
| [Walking Tours](https://en.wikisource.org/wiki/Virginibus_Puerisque_and_Other_Papers/Walking_Tours), Robert Louis Stevenson | Text | Public domain, from Wikisource, whose own additions are CC BY-SA 4.0 |
| [Of Gardens](https://en.wikisource.org/wiki/The_Essays_of_Francis_Bacon/XLVI_Of_Gardens), Francis Bacon, with the notes of Mary Augusta Scott's edition, 1908 | Text | As above |
| [Of Dyeing as an Art](https://en.wikisource.org/wiki/Arts_and_Crafts_Essays/Of_Dyeing_as_an_Art), William Morris | Text | As above |
| [Apollo 8: Earthrise](https://www.nasa.gov/image-article/apollo-8-earthrise/), NASA | Text, picture | NASA's terms, below |
| [Apollo 17: Blue Marble](https://www.nasa.gov/image-article/apollo-17-blue-marble/), NASA | Text, picture | NASA's terms, below |

[NASA's terms](https://www.nasa.gov/nasa-brand-center/images-and-media/), read on 24
December 2026: its content is generally not subject to copyright in the United States.
It asks to be named as the source, and nothing may suggest that it endorses a product.
Some pictures on its sites belong to others and say so: the *Auroras* page has one "used
with permission". Look before adding a page.

## Changing it

Change it on a scratch server or the review server, then download the backup again
(`GET /api/v1/backups/now`) over this file. If the number of items changed, change
`ITEMS` in `.github/workflows/review-server.yml` too.

- **Still to add: a saved Ask answer.** The Ask screenshot needs one, and it has to be
  a real one, so it waits for the review server's AI key. Restore this library there,
  ask "What should I plant by the back wall?", check the answer, and download.
- **To change in that same remake:**
  - Name Pierre Henri Puiseux beside Maurice Loewy in the title of the Moon photograph.
  - In the note "Lines worth keeping", put another line in place of "God Almighty first
    planted a Garden": the library stays clear of religion.
  - Keep NASA's name out of every screenshot frame, where it could look like an
    endorsement. "Apollo 8: Earthrise - NASA" is near the top of Everything.
- **No AI has read these items.** They have tags and notes written by hand and no
  summaries. On a server with an AI key they stay that way until someone asks for it.
- **The dates are set by hand,** September to December 2026, as the API cannot: `created_at`
  in `library.db`, with the server stopped. The app shows a day and a month, then the
  year too once it is another year. The titles of the three Wikisource links
  were shortened the same way.
- **Everything is in a space or is a note,** so nothing turns up in Declutter
  when it is six months old, and the Everything screen stays as pictured.
