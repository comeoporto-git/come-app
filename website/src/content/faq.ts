import type { T } from "@/lib/i18n";

const both = (en: string, pt: string): T => ({ en, pt });

export type Faq = { q: T; a: T; featured?: boolean };

/**
 * Written as direct questions and self-contained answers, so that people,
 * search engines and answer engines can quote any one of them on its own.
 */
export const faqs: Faq[] = [
  {
    featured: true,
    q: both("What is COME?", "O que é a COME?"),
    a: both(
      "COME is a Porto company that creates private food and wine experiences: food tours, cooking classes, a chef and sommelier at home, tailor-made journeys in the north of Portugal, and events for groups and companies. It is a licensed tourism operator in Portugal (RNAAT 1238/2026).",
      "A COME é uma empresa do Porto que cria experiências privadas de comida e vinho: food tours, aulas de cozinha, chef e escanção em casa, viagens por medida no norte de Portugal, e eventos para grupos e empresas. É uma empresa de animação turística licenciada em Portugal (RNAAT 1238/2026).",
    ),
  },
  {
    featured: true,
    q: both("Are the experiences private?", "As experiências são privadas?"),
    a: both(
      "Yes. Every COME experience is private, for your group only. We never mix guests from different bookings.",
      "Sim. Todas as experiências COME são privadas, só para o seu grupo. Nunca juntamos convidados de reservas diferentes.",
    ),
  },
  {
    featured: true,
    q: both("Why are there no prices on the website?", "Porque não há preços no site?"),
    a: both(
      "Because every experience is shaped around your group: its size, the date, the setting and what you love. Tell us a little about your plans and we send a proposal made for you, with the price and terms.",
      "Porque cada experiência é desenhada à volta do seu grupo: o número de pessoas, a data, o cenário e o que gosta. Conte-nos um pouco sobre os seus planos e enviamos uma proposta feita para si, com preço e condições.",
    ),
  },
  {
    featured: true,
    q: both("Can you adapt to dietary requirements?", "Adaptam-se a restrições alimentares?"),
    a: both(
      "Yes. We adapt to any dietary requirement or allergy, including vegetarian, vegan, gluten-free and pregnancy, as long as you tell us before the experience.",
      "Sim. Adaptamo-nos a qualquer restrição alimentar ou alergia, incluindo vegetariana, vegan, sem glúten e gravidez, desde que nos avise antes da experiência.",
    ),
  },
  {
    q: both("Which languages do you host in?", "Em que línguas fazem as experiências?"),
    a: both("Portuguese, English and Spanish.", "Português, inglês e espanhol."),
  },
  {
    q: both("How many guests can join?", "Quantas pessoas podem participar?"),
    a: both(
      "Food tours welcome 2 to 20 guests, Fisherman Road 2 to 10, and cooking classes 1 to 20. A chef and sommelier at home starts at 2 guests. Events are designed for any size, from an intimate dinner to a large group.",
      "Os food tours recebem 2 a 20 pessoas, o Fisherman Road 2 a 10, e as aulas de cozinha 1 a 20. O chef e escanção em casa começa nas 2 pessoas. Os eventos são desenhados para qualquer dimensão, de um jantar íntimo a um grupo grande.",
    ),
  },
  {
    q: both("Are food and wine included?", "A comida e o vinho estão incluídos?"),
    a: both(
      "Yes. Every food tour is a full meal, with food, wine, drinks and a COME host throughout. Cooking classes include the meal and wines, and a chef and sommelier at home includes the shopping, tableware, service and wines.",
      "Sim. Cada food tour é uma refeição completa, com comida, vinho, bebidas e um anfitrião COME do início ao fim. As aulas de cozinha incluem a refeição e os vinhos, e o chef e escanção em casa inclui as compras, a loiça, o serviço e os vinhos.",
    ),
  },
  {
    q: both("Is transport included?", "O transporte está incluído?"),
    a: both(
      "The walking tours in Porto need no transport, and we can meet you at your hotel in central Porto. Fisherman Road and Surprise Surprise! need transport, which is arranged separately: by you, by your travel designer, or by us through trusted partners.",
      "Os percursos a pé no Porto não precisam de transporte, e podemos ir ter consigo ao hotel no centro do Porto. O Fisherman Road e o Surprise Surprise! precisam de transporte, tratado à parte: por si, pela sua agência, ou por nós através de parceiros de confiança.",
    ),
  },
  {
    q: both("Can children join?", "As crianças podem participar?"),
    a: both(
      "Yes, children are welcome on every experience. Tell us their ages and we adapt the food and the pace.",
      "Sim, as crianças são bem-vindas em todas as experiências. Diga-nos as idades e adaptamos a comida e o ritmo.",
    ),
  },
  {
    q: both("Do you work with travel designers, DMCs and hotels?", "Trabalham com agências, DMC e hotéis?"),
    a: both(
      "Yes. Much of our work comes through travel designers, DMCs and concierges. Write to us and we will share our partner information.",
      "Sim. Grande parte do nosso trabalho chega através de agências, DMC e concierges. Escreva-nos e partilhamos a informação para parceiros.",
    ),
  },
  {
    q: both("Where do the experiences take place?", "Onde acontecem as experiências?"),
    a: both(
      "In Porto, on the coast north of the city, in the Douro valley and across the north of Portugal. A chef and sommelier at home happens wherever you are staying; outside Porto and the Douro, we prepare a dedicated proposal.",
      "No Porto, na costa a norte da cidade, no vale do Douro e em todo o norte de Portugal. O chef e escanção em casa acontece onde estiver hospedado; fora do Porto e do Douro, preparamos uma proposta dedicada.",
    ),
  },
  {
    q: both("How do I book?", "Como faço uma reserva?"),
    a: both(
      "Send us an enquiry through the website, by email or by phone, with your dates, the number of guests and what interests you. We reply personally with a proposal, and confirm once you accept it.",
      "Envie-nos um pedido pelo site, por email ou por telefone, com as datas, o número de pessoas e o que lhe interessa. Respondemos pessoalmente com uma proposta, e confirmamos quando a aceitar.",
    ),
  },
];
