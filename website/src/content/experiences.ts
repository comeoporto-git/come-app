import type { Locale, T } from "@/lib/i18n";

export type Experience = {
  slug: string;
  number: string;
  kind: "tour" | "class" | "home" | "event";
  name: T;
  /** One line, used in lists and meta descriptions. */
  line: T;
  facts: { label: T; value: T }[];
  image: { src: string; alt: T; caption: T; position?: string };
  second?: { src: string; alt: T; caption: T; position?: string };
  intro: T;
  /** The experience as it unfolds, in order. */
  moments: { title: T; text: T }[];
  included: T[];
  notes?: T[];
  variants?: { name: T; text: T }[];
  durationIso?: string;
};

const both = (en: string, pt: string): T => ({ en, pt });

export const experiences: Experience[] = [
  {
    slug: "old-school-to-new-school",
    number: "01",
    kind: "tour",
    name: both("Old School to New School", "Old School to New School"),
    line: both(
      "Porto at the table, from the tascas where locals have eaten for generations to the kitchens of a new generation of chefs.",
      "O Porto à mesa, das tascas onde se come há gerações às cozinhas de uma nova geração de chefs.",
    ),
    facts: [
      { label: both("Format", "Formato"), value: both("On foot, in Porto", "A pé, no Porto") },
      { label: both("Duration", "Duração"), value: both("About 4 hours, from 11am", "Cerca de 4 horas, a partir das 11h") },
      { label: both("Group", "Grupo"), value: both("2 to 20 guests, private", "2 a 20 pessoas, privado") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/tasca-octopus.jpg",
      alt: both("A hand reaching for a plate of octopus with paprika at a tasca table", "Uma mão a chegar a um prato de polvo com colorau numa mesa de tasca"),
      caption: both("Octopus, olive oil, paprika. A tasca in Porto.", "Polvo, azeite, colorau. Uma tasca no Porto."),
    },
    second: {
      src: "/images/guindais-table.jpg",
      alt: both("A table laid with glasses and plates on the Guindais steps, the Luís I bridge behind", "Uma mesa posta com copos e pratos nas escadas dos Guindais, com a ponte Luís I ao fundo"),
      caption: both("A table on the Guindais steps.", "Uma mesa nas escadas dos Guindais."),
    },
    intro: both(
      "We walk the city the way it eats. First the classic houses, where the recipes have not changed in decades. Then petiscos reinvented. Finally the signature restaurants of chefs who are rewriting Porto's cooking. Every stop has food and wine, and your host tells the story of each dish and of the street it comes from.",
      "Percorremos a cidade como ela come. Primeiro as casas clássicas, onde as receitas não mudam há décadas. Depois os petiscos reinventados. Por fim, os restaurantes de autor de chefs que estão a reescrever a cozinha do Porto. Cada paragem tem comida e vinho, e o anfitrião conta a história de cada prato e da rua de onde vem.",
    ),
    moments: [
      { title: both("We meet you", "Vamos ter consigo"), text: both("At your hotel, if it is in central Porto, or at a point we agree.", "No seu hotel, se for no centro do Porto, ou num ponto combinado.") },
      { title: both("The old school", "A velha guarda"), text: both("Tascas and classic houses, and the dishes Porto has always eaten.", "Tascas e casas clássicas, e os pratos que o Porto sempre comeu.") },
      { title: both("Petiscos, reinvented", "Petiscos reinventados"), text: both("The same flavours, read by younger cooks.", "Os mesmos sabores, lidos por cozinheiros mais novos.") },
      { title: both("The new school", "A nova escola"), text: both("A signature kitchen, and a chef's view of where Portuguese cooking is going.", "Uma cozinha de autor, e o olhar de um chef sobre o futuro da cozinha portuguesa.") },
    ],
    variants: [
      {
        name: both("With a chef", "Com chef"),
        text: both(
          "Halfway through, a chef cooks a petisco for your group alone. An unexpected moment, and a conversation with one of the cooks behind the city's new food.",
          "A meio do percurso, um chef cozinha um petisco só para o seu grupo. Um momento inesperado, e uma conversa com um dos cozinheiros por trás da nova comida da cidade.",
        ),
      },
    ],
    included: [
      both("A full meal across every stop", "Uma refeição completa ao longo das paragens"),
      both("Wine and drinks chosen for each dish", "Vinho e bebidas escolhidos para cada prato"),
      both("A COME host with you throughout", "Um anfitrião COME sempre consigo"),
    ],
    notes: [both("We adapt to any dietary requirement, as long as we know before the day.", "Adaptamo-nos a qualquer restrição alimentar, desde que saibamos antes do dia.")],
    durationIso: "PT4H",
  },
  {
    slug: "fisherman-road",
    number: "02",
    kind: "tour",
    name: both("Fisherman Road", "Fisherman Road"),
    line: both(
      "Up the coast to the fish market at Angeiras, a chef cooking by the beach, and the fish restaurants of Leça and Matosinhos.",
      "Pela costa até à lota de Angeiras, um chef a cozinhar junto à praia, e as casas de peixe de Leça e Matosinhos.",
    ),
    facts: [
      { label: both("Format", "Formato"), value: both("The north coast, by car", "A costa norte, de carro") },
      { label: both("Duration", "Duração"), value: both("About 4 hours, from 11am", "Cerca de 4 horas, a partir das 11h") },
      { label: both("Group", "Grupo"), value: both("2 to 10 guests, private", "2 a 10 pessoas, privado") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/table-by-boat.jpg",
      alt: both("A table for two on the sand beside a fishing boat", "Uma mesa para dois na areia ao lado de um barco de pesca"),
      caption: both("A table for two, beside the boats.", "Uma mesa para dois, junto aos barcos."),
    },
    second: {
      src: "/images/fire-beach.jpg",
      alt: both("Cooks at a tall iron fire grill on the beach, with turbot hanging over the coals", "Cozinheiros junto a uma grelha alta de ferro na praia, com pregado pendurado sobre as brasas"),
      caption: both("Turbot over the coals, by the sea.", "Pregado sobre as brasas, junto ao mar."),
      position: "50% 60%",
    },
    intro: both(
      "A morning that follows the fish. We drive north along the coast to Angeiras, where the boats come in and the market sells what the sea gave that day. By the beach, a chef cooks for your group. The day ends at a traditional restaurant in Leça or Matosinhos, around the local fish and shellfish.",
      "Uma manhã que segue o peixe. Subimos a costa até Angeiras, onde os barcos chegam e a lota vende o que o mar deu nesse dia. Junto à praia, um chef cozinha para o seu grupo. O dia termina numa casa tradicional em Leça ou Matosinhos, à volta do peixe e marisco da costa.",
    ),
    moments: [
      { title: both("North along the coast", "Para norte, pela costa"), text: both("We leave at 11am and drive up to Angeiras.", "Saímos às 11h e subimos até Angeiras.") },
      { title: both("The market", "A lota"), text: both("Fish and shellfish straight from the boats, and the people who catch them.", "Peixe e marisco acabados de chegar dos barcos, e quem os apanha.") },
      { title: both("A chef by the beach", "Um chef junto à praia"), text: both("A dish cooked for your group, with the sea a few steps away.", "Um prato cozinhado para o seu grupo, com o mar a poucos passos.") },
      { title: both("Lunch in Matosinhos", "Almoço em Matosinhos"), text: both("A traditional house in Leça or Matosinhos, and the fish of the coast.", "Uma casa tradicional em Leça ou Matosinhos, e o peixe da costa.") },
    ],
    included: [
      both("Food and wine throughout", "Comida e vinho ao longo do dia"),
      both("A chef cooking for your group", "Um chef a cozinhar para o seu grupo"),
      both("A COME host with you throughout", "Um anfitrião COME sempre consigo"),
    ],
    notes: [
      both("Transport is needed and arranged separately: by you, by your travel designer, or by us through trusted partners.", "É preciso transporte, tratado à parte: por si, pela sua agência, ou por nós através de parceiros de confiança."),
    ],
    durationIso: "PT4H",
  },
  {
    slug: "surprise-surprise",
    number: "03",
    kind: "tour",
    name: both("Surprise Surprise!", "Surprise Surprise!"),
    line: both(
      "A journey designed around what you want to discover in the north: a wine, a way of cooking, a region. In the Douro, quintas, the valley and the river.",
      "Uma viagem desenhada à volta do que quer descobrir no norte: um vinho, uma forma de cozinhar, uma região. No Douro, quintas, o vale e o rio.",
    ),
    facts: [
      { label: both("Format", "Formato"), value: both("Northern Portugal, tailor-made", "Norte de Portugal, por medida") },
      { label: both("Duration", "Duração"), value: both("A full day, or as long as it needs", "Um dia inteiro, ou o que for preciso") },
      { label: both("Group", "Grupo"), value: both("2 to 20 guests, private", "2 a 20 pessoas, privado") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/douro-boat.jpg",
      alt: both("Guests on a sailing boat on the Douro, terraced vineyards behind", "Convidados num veleiro no Douro, com vinhas em socalcos ao fundo"),
      caption: both("On the river, below the terraces of the Douro.", "No rio, por baixo dos socalcos do Douro."),
    },
    second: {
      src: "/images/sommelier-pour.jpg",
      alt: both("A sommelier pouring white wine into two glasses", "Um escanção a servir vinho branco em dois copos"),
      caption: both("A white from the north, poured on a terrace.", "Um branco do norte, servido num terraço."),
      position: "50% 40%",
    },
    intro: both(
      "Some guests know exactly what they came for. Others want to be surprised. We start with a conversation and design a day, or several, around it. In the Douro we have a route we love: quintas and their cellars, lunch in the valley, and the river from a boat. For other regions and themes, we build it with you.",
      "Há quem saiba exatamente ao que vem. Há quem queira ser surpreendido. Começamos com uma conversa e desenhamos um dia, ou vários, à volta dela. No Douro temos um percurso de que gostamos muito: quintas e as suas caves, almoço no vale, e o rio visto de um barco. Para outras regiões e temas, construímos consigo.",
    ),
    moments: [
      { title: both("A conversation", "Uma conversa"), text: both("What you love, what you want to learn, how you like to travel.", "O que gosta, o que quer conhecer, como gosta de viajar.") },
      { title: both("The quintas", "As quintas"), text: both("Visits and tastings with the people who make the wine.", "Visitas e provas com quem faz o vinho.") },
      { title: both("Lunch in the valley", "Almoço no vale"), text: both("A long table, and the cooking of the region.", "Uma mesa longa, e a cozinha da região.") },
      { title: both("The river", "O rio"), text: both("The Douro from the water, as the light changes.", "O Douro visto da água, à medida que a luz muda.") },
    ],
    included: [
      both("A programme designed for you", "Um programa desenhado para si"),
      both("Visits, tastings and meals", "Visitas, provas e refeições"),
      both("A COME host with you throughout", "Um anfitrião COME sempre consigo"),
    ],
    notes: [
      both("Transport is needed and arranged separately: by you, by your travel designer, or by us through trusted partners.", "É preciso transporte, tratado à parte: por si, pela sua agência, ou por nós através de parceiros de confiança."),
    ],
    durationIso: "PT8H",
  },
  {
    slug: "cooking-classes",
    number: "04",
    kind: "class",
    name: both("Cooking classes", "Aulas de cozinha"),
    line: both(
      "Portuguese classics cooked alongside a Porto chef, in a home kitchen or a restaurant, ending at the table.",
      "Clássicos portugueses cozinhados ao lado de um chef do Porto, numa cozinha de casa ou de restaurante, a acabar à mesa.",
    ),
    facts: [
      { label: both("Format", "Formato"), value: both("A chef's kitchen in Porto", "A cozinha de um chef no Porto") },
      { label: both("Duration", "Duração"), value: both("About 4 hours", "Cerca de 4 horas") },
      { label: both("Group", "Grupo"), value: both("1 to 20 guests, private", "1 a 20 pessoas, privado") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/cooks-beach.jpg",
      alt: both("Two cooks in COME aprons preparing dishes at a table by the sea", "Dois cozinheiros com aventais COME a preparar pratos numa mesa junto ao mar"),
      caption: both("Hands at work, before the guests sit down.", "Mãos ao trabalho, antes de os convidados se sentarem."),
      position: "40% 50%",
    },
    intro: both(
      "Guests cook the dishes Portugal grew up on, and hear the story behind each one. The class always ends the same way: at the table, eating what you made, with wines to match.",
      "Os convidados cozinham os pratos com que Portugal cresceu, e ouvem a história de cada um. A aula acaba sempre da mesma forma: à mesa, a comer o que se fez, com vinhos a condizer.",
    ),
    moments: [],
    variants: [
      {
        name: both("At the chef's house", "Em casa do chef"),
        text: both(
          "For up to 10 guests. A class in the chef's own home, ending at their table.",
          "Até 10 pessoas. Uma aula na casa do próprio chef, a terminar à sua mesa.",
        ),
      },
      {
        name: both("At Barro, from the market", "No Barro, a partir do mercado"),
        text: both(
          "For 10 to 20 guests. We start at Mercado do Bolhão, buying what we will cook, then move to the kitchen at Barro restaurant. Everyone takes the recipes home.",
          "De 10 a 20 pessoas. Começamos no Mercado do Bolhão, a comprar o que vamos cozinhar, e seguimos para a cozinha do restaurante Barro. Todos levam as receitas para casa.",
        ),
      },
    ],
    included: [
      both("The class, the meal and the wines", "A aula, a refeição e os vinhos"),
      both("Ingredients, chosen by the chef", "Os ingredientes, escolhidos pelo chef"),
      both("The recipes, to take home", "As receitas, para levar para casa"),
    ],
    notes: [both("We adapt to any dietary requirement, as long as we know before the day.", "Adaptamo-nos a qualquer restrição alimentar, desde que saibamos antes do dia.")],
    durationIso: "PT4H",
  },
  {
    slug: "chef-and-sommelier-at-home",
    number: "05",
    kind: "home",
    name: both("Chef and sommelier at home", "Chef e escanção em casa"),
    line: both(
      "A chef and a sommelier at your table, wherever you are staying. We take care of everything.",
      "Um chef e um escanção à sua mesa, onde quer que esteja. Tratamos de tudo.",
    ),
    facts: [
      { label: both("Where", "Onde"), value: both("Your home, villa or quinta", "A sua casa, villa ou quinta") },
      { label: both("Region", "Região"), value: both("Porto and the Douro; elsewhere on request", "Porto e Douro; outros locais a pedido") },
      { label: both("Group", "Grupo"), value: both("From 2 guests", "A partir de 2 pessoas") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/candlelit-plate.jpg",
      alt: both("A dessert carried to the table by candlelight", "Uma sobremesa levada à mesa à luz das velas"),
      caption: both("The last course, by candlelight.", "O último prato, à luz das velas."),
      position: "50% 40%",
    },
    intro: both(
      "A chef and a sommelier come to you: your home, or the house or villa where you are staying. We bring everything: the shopping, plates and glasses, service at the table, and wines chosen by the sommelier for each dish. All three menus have the same number of courses. The style of cooking, and the wines, are what change.",
      "Um chef e um escanção vão até si: a sua casa, ou a casa ou villa onde está hospedado. Levamos tudo: as compras, pratos e copos, o serviço à mesa, e vinhos escolhidos pelo escanção para cada prato. Os três menus têm o mesmo número de pratos. O que muda é o estilo de cozinha, e os vinhos.",
    ),
    moments: [],
    variants: [
      { name: both("Traditional Portuguese", "Tradicional português"), text: both("Portuguese cooking as it has always been.", "A cozinha portuguesa como sempre foi.") },
      { name: both("New Portuguese cuisine", "Nova cozinha portuguesa"), text: both("The classics, revisited by a new generation.", "Os clássicos, revisitados por uma nova geração.") },
      { name: both("Fine dining", "Fine dining"), text: both("A chef's tasting menu.", "Um menu de degustação do chef.") },
    ],
    included: [
      both("Chef, sommelier and table service", "Chef, escanção e serviço à mesa"),
      both("Shopping, tableware and glassware", "Compras, loiça e copos"),
      both("Wines chosen for each course", "Vinhos escolhidos para cada prato"),
    ],
    notes: [both("We adapt to any dietary requirement, as long as we know before the day.", "Adaptamo-nos a qualquer restrição alimentar, desde que saibamos antes do dia.")],
  },
  {
    slug: "tailor-made-events",
    number: "06",
    kind: "event",
    name: both("Tailor-made events", "Eventos por medida"),
    line: both(
      "Food and wine for groups and companies, planned from the first idea to the last coffee, in places that surprise.",
      "Comida e vinho para grupos e empresas, planeados da primeira ideia ao último café, em lugares que surpreendem.",
    ),
    facts: [
      { label: both("For", "Para"), value: both("Groups, companies, associations", "Grupos, empresas, associações") },
      { label: both("Where", "Onde"), value: both("A beach, a castle, a factory, a staircase", "Uma praia, um castelo, uma fábrica, umas escadas") },
      { label: both("Scale", "Dimensão"), value: both("From an aperitif to a seated dinner", "De um aperitivo a um jantar sentado") },
      { label: both("Languages", "Línguas"), value: both("Portuguese, English, Spanish", "Português, inglês, espanhol") },
    ],
    image: {
      src: "/images/long-table-beach.jpg",
      alt: both("A long white table laid on the sand among fishing boats", "Uma mesa longa e branca posta na areia entre barcos de pesca"),
      caption: both("A long table among the fishing boats.", "Uma mesa longa entre os barcos de pesca."),
    },
    second: {
      src: "/images/wine-from-sea.jpg",
      alt: both("Two hosts walking out of the sea carrying bottles of wine", "Dois anfitriões a sair do mar com garrafas de vinho"),
      caption: both("The wine came from the sea.", "O vinho veio do mar."),
      position: "50% 30%",
    },
    intro: both(
      "Every event starts with a conversation: the place, the guests, the hour, and what you want them to feel. We work with a small circle of chefs and front-of-house people who love making guests happy, and we like settings that ask something of us: a beach, a staircase in the old town, a castle, the middle of the countryside, an abandoned factory. We take care of everything, from the decoration to the coffee.",
      "Cada evento começa com uma conversa: o lugar, os convidados, a hora, e o que quer que sintam. Trabalhamos com um círculo pequeno de chefs e equipas de sala que adoram fazer os convidados felizes, e gostamos de cenários que nos desafiam: uma praia, umas escadas no centro histórico, um castelo, o meio do campo, uma fábrica abandonada. Tratamos de tudo, da decoração ao café.",
    ),
    moments: [],
    variants: [
      { name: both("We light the coals", "Acendemos as brasas"), text: both("Lunches on the beach, cooked over an open fire.", "Almoços na praia, cozinhados em fogo aberto.") },
      { name: both("Companies", "Empresas"), text: both("Programmes for companies and associations visiting Porto.", "Programas para empresas e associações de visita ao Porto.") },
      { name: both("Private tastings and dinners", "Provas e jantares privados"), text: both("From an aperitif to a seated dinner, with wines chosen by our sommelier.", "De um aperitivo a um jantar sentado, com vinhos escolhidos pelo nosso escanção.") },
    ],
    included: [
      both("Concept, menu and wines", "Conceito, menu e vinhos"),
      both("Chefs, service and setting", "Chefs, serviço e cenário"),
      both("A dedicated proposal for your event", "Uma proposta dedicada ao seu evento"),
    ],
  },
];

export function getExperience(slug: string) {
  return experiences.find((e) => e.slug === slug);
}

export function tr(t: T, locale: Locale) {
  return t[locale];
}
