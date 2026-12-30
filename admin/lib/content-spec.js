/* ============================================================================
   content-spec.mjs — what the portal can edit on the page, described once.

   The admin builds its editor from this, and schema.mjs checks every save
   against it. Adding a field to the page means: add it to SITE in index.html,
   add it here, and both the editor and the checks follow.

   Field types
     pair      an English box and an Arabic box          -> {en, ar}
     area      the same, but tall boxes                  -> {en, ar}
     text      one plain box (same in both languages)    -> "..."
     url       a full web address                        -> "https://..."
     image     a picture, picked or uploaded             -> "assets/x.jpg"
     color     a colour                                  -> "#8b3dff"
     bool      a switch                                  -> true / false
     pairList  a list of bilingual lines                 -> [{en, ar}, …]
     group     a few fields kept together                -> { … }
     list      a list of repeating blocks                -> [{ … }, …]
   ========================================================================= */

export const SECTIONS = [
  {
    key: 'hero',
    label: 'The top of the page',
    hint: 'The first thing anyone sees: the big headline, the paragraph under it and the two buttons.',
    fields: [
      { k: 'badge', label: 'Small badge, left', type: 'pair' },
      { k: 'note', label: 'Small note, right', type: 'pair' },
      { k: 'titleA', label: 'Headline, first part', type: 'pair', help: 'Ends with a comma on the live site.' },
      { k: 'titleHi', label: 'The highlighted word', type: 'pair', help: 'Shown selected, with the little handles around it.' },
      { k: 'titleRest', label: 'Headline, grey part', type: 'pair' },
      { k: 'lede', label: 'The paragraph', type: 'area' },
      { k: 'ctaEvents', label: 'First button', type: 'pair' },
      { k: 'ctaCommunity', label: 'Second button', type: 'pair' },
      { k: 'dates', label: 'The line beside the date circles', type: 'pair' },
      { k: 'slides', label: 'Rotating lines', type: 'pairList', help: 'They fade in and out one after another.', max: 8 }
    ]
  },

  {
    key: 'stats',
    label: 'The three numbers',
    hint: 'The three cards under the top of the page.',
    type: 'list', min: 1, max: 6, itemLabel: 'Number',
    fields: [
      { k: 'n', label: 'The number', type: 'text', help: 'A number, or the word “events” or “venues” to count them automatically.' },
      { k: 'k', label: 'Label above it', type: 'pair' },
      { k: 't', label: 'Line under it', type: 'pair' }
    ]
  },

  {
    key: 'ksa',
    label: 'Jeddah gallery',
    hint: 'Photos from your own meetups, with the heading above them.',
    fields: [
      { k: 'eyebrow', label: 'Small heading', type: 'pair' },
      { k: 'title', label: 'Big heading', type: 'pair' },
      { k: 'titleAccent', label: 'and the coloured word', type: 'pair' },
      { k: 'text', label: 'The paragraph', type: 'area' },
      { k: 'cta', label: 'The button', type: 'pair' },
      {
        k: 'shots', label: 'Photos', type: 'list', min: 1, max: 12, itemLabel: 'Photo',
        fields: [
          { k: 'img', label: 'Picture', type: 'image' },
          { k: 'wide', label: 'Double width', type: 'bool' },
          { k: 'cap', label: 'Caption', type: 'pair' }
        ]
      }
    ]
  },

  {
    key: 'cwt',
    label: 'Canva World Tour gallery',
    hint: 'Photos from tour stops around the world.',
    fields: [
      { k: 'eyebrow', label: 'Small heading', type: 'pair' },
      { k: 'title', label: 'Big heading', type: 'pair' },
      { k: 'titleAccent', label: 'and the coloured word', type: 'pair' },
      { k: 'text', label: 'The paragraph', type: 'area' },
      { k: 'note', label: 'The line under the photos', type: 'pair' },
      {
        k: 'shots', label: 'Photos', type: 'list', min: 1, max: 12, itemLabel: 'Photo',
        fields: [
          { k: 'img', label: 'Picture', type: 'image' },
          { k: 'wide', label: 'Double width', type: 'bool' },
          { k: 'cap', label: 'Caption', type: 'pair' }
        ]
      }
    ]
  },

  {
    key: 'instagram',
    label: 'Instagram strip',
    hint: 'The row of posts near the bottom. Each one links to the real post.',
    fields: [
      { k: 'heading', label: 'The line under the row', type: 'pair' },
      {
        k: 'posts', label: 'Posts', type: 'list', min: 1, max: 12, itemLabel: 'Post',
        fields: [
          { k: 'img', label: 'Picture', type: 'image' },
          { k: 'link', label: 'Link to the post', type: 'url' },
          { k: 'date', label: 'When it went up', type: 'text', help: 'Shown only to screen readers.' }
        ]
      }
    ]
  },

  {
    key: 'speakers',
    label: 'Speakers',
    hint: 'You and the guest speakers. A card with no picture shows the initials or a silhouette.',
    type: 'list', min: 1, max: 24, itemLabel: 'Speaker',
    fields: [
      { k: 'name', label: 'Name', type: 'pair' },
      { k: 'co', label: 'Where they are from', type: 'pair' },
      { k: 'role', label: 'What they do', type: 'pair' },
      { k: 'photo', label: 'Photo', type: 'image' },
      { k: 'mono', label: 'Initials, if there is no photo', type: 'text' },
      { k: 'bg', label: 'Card colour', type: 'color' },
      { k: 'badge', label: 'Badge on the card', type: 'pair', help: 'Leave empty for none.' },
      { k: 'tba', label: 'Not announced yet', type: 'bool' },
      { k: 'link', label: 'Where the card goes', type: 'text', help: 'community, speakers, or event-<web address of an event>.' },
      { k: 'events', label: 'Shown on which events', type: 'text', help: 'Web addresses of events, separated by commas. Leave empty for none.' }
    ]
  },

  {
    key: 'venues',
    label: 'Venues and hosts',
    hint: 'The logos in the “Made possible by our hosts” row. These also feed the “Venues in Jeddah” number.',
    type: 'list', min: 0, max: 12, itemLabel: 'Venue',
    fields: [
      { k: 'name', label: 'Name', type: 'pair' },
      { k: 'k', label: 'Small line under it', type: 'pair' },
      { k: 'bg', label: 'Background behind the logo', type: 'color' },
      { k: 'logo', label: 'Logo', type: 'text', help: 'The logos that came with the site are “wadi” and “ws”. Or the path to a picture.' }
    ]
  },

  {
    key: 'teams',
    label: 'The teams',
    hint: 'The four teams behind every event.',
    type: 'list', min: 0, max: 12, itemLabel: 'Team',
    fields: [
      { k: 'name', label: 'Team', type: 'pair' },
      { k: 'color', label: 'Colour', type: 'color' },
      { k: 'text', label: 'What they do', type: 'pair' }
    ]
  },

  {
    key: 'values',
    label: 'What we believe',
    hint: 'How you run the community.',
    type: 'list', min: 0, max: 12, itemLabel: 'Value',
    fields: [
      { k: 'name', label: 'The value', type: 'pair' },
      { k: 'text', label: 'What it means', type: 'pair' }
    ]
  },

  {
    key: 'partners',
    label: 'Partner packages',
    hint: 'The two sponsorship packages, their prices and what each one includes.',
    fields: [
      { k: 'eyebrow', label: 'Small heading', type: 'pair' },
      { k: 'title', label: 'Big heading', type: 'pair' },
      { k: 'titleAccent', label: 'and the coloured word', type: 'pair' },
      { k: 'intro', label: 'The paragraph', type: 'area' },
      { k: 'currency', label: 'Currency', type: 'text' },
      { k: 'cta', label: 'The button on both packages', type: 'pair' },
      { k: 'base', label: 'In both packages', type: 'pairList', max: 20 },
      { k: 'more', label: 'Only in the bigger package', type: 'pairList', max: 20 },
      {
        k: 'tier1', label: 'The smaller package', type: 'group',
        fields: [
          { k: 'label', label: 'Name', type: 'pair' },
          { k: 'price', label: 'Price', type: 'text' }
        ]
      },
      {
        k: 'tier2', label: 'The bigger package', type: 'group',
        fields: [
          { k: 'label', label: 'Name', type: 'pair' },
          { k: 'price', label: 'Price', type: 'text' },
          { k: 'note', label: 'The small print under it', type: 'pair' }
        ]
      },
      { k: 'footnote', label: 'The line under both', type: 'area' }
    ]
  },

  {
    key: 'faq',
    label: 'Questions and answers',
    hint: 'The questions people open at the bottom of the home page.',
    type: 'list', min: 0, max: 30, itemLabel: 'Question',
    fields: [
      { k: 'q', label: 'The question', type: 'pair' },
      { k: 'a', label: 'The answer', type: 'area' }
    ]
  },

  {
    key: 'contact',
    label: 'Contact and links',
    hint: 'Used by every button and link on the site that points somewhere else.',
    fields: [
      { k: 'instagram', label: 'Instagram page', type: 'url' },
      { k: 'igHandle', label: 'Instagram name', type: 'text' },
      { k: 'linkedin', label: 'LinkedIn page', type: 'url' },
      { k: 'luma', label: 'Luma calendar', type: 'url' },
      { k: 'whatsapp', label: 'WhatsApp link', type: 'url', help: 'Looks like https://wa.me/966…' },
      { k: 'whatsappLabel', label: 'WhatsApp number as written', type: 'text' },
      { k: 'place', label: 'Where you are', type: 'pair' }
    ]
  },

  {
    key: 'footer',
    label: 'The bottom of the page',
    hint: 'The closing panel and the footer under it.',
    fields: [
      { k: 'madeIn', label: 'Beside the logo', type: 'pair' },
      { k: 'closingTitle', label: 'Closing headline', type: 'pair' },
      { k: 'closingText', label: 'Closing line', type: 'pair' },
      { k: 'closingCta', label: 'Closing button', type: 'pair' },
      { k: 'about', label: 'About the community', type: 'area' },
      { k: 'copyright', label: 'The small print', type: 'area' }
    ]
  }
];

/* Quick lookup, and the list of section keys the data file may carry. */
export const SECTION_KEYS = SECTIONS.map(s => s.key);
export const sectionByKey = key => SECTIONS.find(s => s.key === key);
