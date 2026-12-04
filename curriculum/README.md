# Lexicon Curriculum

Private courses of study on your phone. Runs from this repo on GitHub Pages and needs no subscription.

Open: https://frugmesusan.github.io/Lexicon/curriculum/

## How it works

- Up to 15 topics (courses) at a time. The first screen lists each one with where you are and what is next.
- Each topic is about 15 lessons of 20 minutes or less, in 5 phases: Overview, Foundations, Going deeper, Putting it to use, Looking back.
- Each lesson has teaching text with pictures, a 5 question quiz, three homework prompts (choose one and write it in your notebook), and sources.
- No dates. Finish a lesson (answer every quiz question, then choose Finish) to open the next. Finished lessons can be read again. Later lessons are shown grayed with their titles.
- Progress is saved on the device only. Use the menu on the first screen to back up and restore.
- Pictures load from Wikipedia and Wikimedia Commons the first time you view them, then are kept on the phone.

## Adding topics

- Topics in the `topics/` folder of this repo are added automatically when the app opens online. List each one in `topics/index.json` as `{"id": "...", "file": "....txt", "rev": 1}`. Raising `rev` updates the lessons and keeps your progress.
- Or choose Add a topic in the app. Choose Make one in a free Claude chat to copy a prompt, paste it into claude.ai, then paste the reply back in the app. Claude sends 3 lessons at a time. Paste each later batch with Add lessons to this topic.

## Topic file format

```
TOPIC: Title
ID: short-id
REV: 1
IMAGE: wiki:Article title
ABOUT: Two sentences.
OUTLINE:
1 | Overview | Lesson title

=== LESSON 1 | Overview | Lesson title | 15
IMAGE: wiki:Article title
TEXT:
## Heading
Paragraph with **bold**.
- bullet
> Key idea
[image: wiki:Article title | Caption]
QUIZ:
Q: Question?
- wrong
* right
WHY: Explanation.
HOMEWORK:
- prompt
SOURCES:
- Name | https://example.org
```

Picture specs: `wiki:Article title` (lead picture of that Wikipedia article), `file:Name.jpg` (Wikimedia Commons file), `commons:search words`.
