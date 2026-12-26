/* Wishes by age and surprise ideas by relation. Everything is written into the app, so it works offline and costs nothing. */

const ORD = (n) => {
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + "th";
  return n + (["th", "st", "nd", "rd"][n % 10] || "th");
};

const MILESTONES = {
  1: "One whole year of smiles, mess and wonder. The first of many.",
  5: "Five years old and the whole world is a playground. Keep asking questions.",
  10: "Double digits at last! Ten years of curiosity. Keep it going.",
  13: "Thirteen. A new chapter opens today. Write it bravely.",
  16: "Sixteen, with plenty of road ahead. Enjoy every turn of it.",
  18: "Eighteen. The doors are open and the choices are yours. Go and meet the world.",
  21: "Twenty-one today. Here is to big dreams, good company and a few good stories.",
  25: "A quarter of a century and you are only getting started.",
  30: "Thirty looks good on you. Better judgement, same spark.",
  40: "Forty is not a number to dread. It is experience with energy to spare.",
  50: "Fifty years of living well. The best chapters are still being written.",
  60: "Sixty, and every year of it shows in your wisdom and your warmth.",
  70: "Seventy years of stories. Thank you for every one you have shared.",
  75: "Seventy-five years of strength and grace. You inspire everyone around you.",
  80: "Eighty wonderful years. Your life is a gift to all who know you.",
  90: "Ninety years of love, work and laughter. What a life.",
  100: "A hundred years. A whole century of living. Hats off to you.",
};

const BANDS = [
  { max: 12, lines: [
    "May your {ord} year be full of cake, games and everything that makes you giggle.",
    "Another year of running faster, learning more and dreaming bigger. {age} suits you.",
    "Wishing you a day full of surprises and a year full of adventures.",
    "You make our days brighter just by being you. Enjoy every minute of your day.",
  ] },
  { max: 19, lines: [
    "You are at the age where everything is possible. Chase what excites you.",
    "May this year bring good friends, good grades and a few unforgettable moments.",
    "Be proud of how far you have come at {age}. The best is still ahead.",
    "Stay curious, stay kind and keep believing in yourself.",
  ] },
  { max: 29, lines: [
    "The twenties are for trying, learning and trying again. May this year reward you for it.",
    "Wishing you courage for new beginnings and time for the people who matter.",
    "At {age} you are building the life you want. Keep going, it is working.",
    "May your goals get closer every day and your worries get smaller.",
  ] },
  { max: 39, lines: [
    "Your thirties bring clarity and confidence. May this year bring you both in plenty.",
    "At {age} you know what matters. Wishing you more of it.",
    "May your hard work turn into success and your success into happy moments.",
    "Wishing you health, joy and enough time to enjoy what you have built.",
  ] },
  { max: 49, lines: [
    "Your forties bring strength and perspective. May this year bring peace and plenty of laughter.",
    "At {age} you have earned every smile line. Wear them proudly.",
    "May your year be full of good health, good food and good company.",
    "Experience looks wonderful on you. Here is to another great year.",
  ] },
  { max: 59, lines: [
    "Your fifties are about enjoying what you have worked for. May this year be a joy.",
    "At {age} you are proof that life gets richer with time.",
    "Wishing you good health, calm days and many reasons to celebrate.",
    "May the year ahead be as generous to you as you have been to others.",
  ] },
  { max: 200, lines: [
    "Your wisdom and warmth make our lives better. May this year be gentle and happy.",
    "At {age}, every year is a gift, and so are you. Wishing you health and happiness.",
    "May your days be peaceful, your heart full and your family close.",
    "Thank you for the guidance and the love. Wishing you a joyful year ahead.",
  ] },
];

const GENERIC = [
  "May this year bring you good health, happiness and everything you hope for.",
  "Wishing you a day filled with laughter and a year filled with good things.",
  "Another year older, another year better. Enjoy your special day.",
  "May every wish you make today come true.",
];

const FRAME = {
  Family: { greet: "Happy Birthday, {n}!", close: "With all my love." },
  Friend: { greet: "Happy Birthday, {n}!", close: "Lucky to have you as a friend. Let's celebrate soon!" },
  Colleague: { greet: "Happy Birthday, {n}.", close: "Wishing you a wonderful year ahead." },
  Other: { greet: "Happy Birthday, {n}!", close: "Warm wishes to you." },
};

function fill(s, v) {
  return s.replace(/\{n\}/g, v.n).replace(/\{age\}/g, v.age).replace(/\{ord\}/g, v.ord);
}

/* Returns a list of ready-to-send messages for this person. */
export function quotes(o) {
  const n = o.nick || o.name;
  const age = o.age && o.age > 0 ? o.age : null;
  const v = { n: n, age: age || "", ord: age ? ORD(age) : "" };
  const frame = FRAME[o.rel] || FRAME.Other;
  let lines;
  if (age) {
    const band = BANDS.find((b) => age <= b.max);
    lines = band.lines.slice();
    if (MILESTONES[age]) lines.unshift(MILESTONES[age]);
  } else {
    lines = GENERIC.slice();
  }
  return lines.map((l) => fill(frame.greet, v) + "\n\n" + fill(l, v) + "\n\n" + frame.close);
}

const IDEAS = {
  Family: [
    "Cook their favourite meal and serve it as a surprise breakfast or dinner.",
    "Put together a small album of old family photos with a short note on each.",
    "Gather the whole family for a surprise video call with everyone saying one wish.",
    "Write a letter listing ten things you love about them.",
    "Decorate their room or the house while they are out.",
    "Take them for a day out to a place they have always wanted to visit.",
    "Order their favourite cake and have it arrive at midnight.",
    "Plan a small get-together with relatives they have not met for long.",
  ],
  Friend: [
    "Plan a midnight celebration with a cake and a few close friends.",
    "Make a short video with clips of friends wishing them.",
    "Book a table at their favourite restaurant and invite the group.",
    "Gift something connected to a shared memory, like a framed photo from a trip.",
    "Plan a day trip or movie night they will not expect.",
    "Create a playlist of songs that remind you of your friendship.",
    "Organise a surprise party and keep the date a secret till the last day.",
    "Write a funny card full of inside jokes.",
  ],
  Colleague: [
    "Organise a small cake-cutting at the office with the team.",
    "Get a card signed by everyone on the team.",
    "Send a thoughtful message in the team group in the morning.",
    "Gift a useful desk item such as a notebook or a plant.",
    "Order their favourite snack or coffee to their desk.",
    "Arrange a short team lunch to celebrate.",
  ],
  Other: [
    "Send a warm personal message in the morning.",
    "Call them instead of texting and keep it short and cheerful.",
    "Send a small gift that suits their hobbies.",
    "Post a kind note or memory about them.",
  ],
};

const BY_AGE = {
  child: [
    "Plan a treasure hunt with small prizes around the house.",
    "Give a book or a game they will love, with a message on the first page.",
    "Organise a small party with their friends and simple games.",
  ],
  teen: [
    "Gift something connected to their hobby or favourite team.",
    "Plan an outing with friends and let them choose the place.",
    "Give them a personal diary or a nice pair of headphones with a note.",
  ],
  adult: [
    "Plan a quiet dinner with the people who matter most to them.",
    "Gift an experience instead of an item, such as a class or a short trip.",
    "Give a handwritten note along with a small gift they can use daily.",
  ],
  senior: [
    "Spend a full afternoon with them and listen to their old stories.",
    "Make a digital album of old photos and play it for them.",
    "Gather the family for a simple lunch at their home.",
  ],
};

function shuffle(a) {
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = x[i]; x[i] = x[j]; x[j] = t;
  }
  return x;
}

/* Returns 6 ideas, mixing the relation pool with an age pool. */
export function ideas(o) {
  const age = o.age && o.age > 0 ? o.age : null;
  const group = !age ? "adult" : age <= 12 ? "child" : age <= 19 ? "teen" : age >= 60 ? "senior" : "adult";
  const base = shuffle(IDEAS[o.rel] || IDEAS.Other).slice(0, 4);
  const extra = shuffle(BY_AGE[group]).slice(0, 2);
  return base.concat(extra);
}
