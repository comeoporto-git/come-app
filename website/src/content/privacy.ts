import type { Locale } from "@/lib/i18n";
import { site } from "./site";

// A plain-language notice. Have it reviewed by your legal adviser before launch.
export function privacySections(locale: Locale): { title: string; text: string }[] {
  if (locale === "pt") {
    return [
      { title: "Quem somos", text: `A COME (${site.legalNote}) é responsável pelos dados recolhidos neste site. Contacto: ${site.email}.` },
      { title: "O que recolhemos", text: "Apenas o que nos envia no formulário de pedido: nome, email, telefone se o indicar, datas, número de pessoas e a sua mensagem. Se usar o concierge, a conversa só nos chega se a anexar ao pedido." },
      { title: "Para quê", text: "Para responder ao seu pedido e preparar a sua experiência. Não usamos os seus dados para publicidade e não os vendemos." },
      { title: "Concierge digital", text: "As mensagens que escreve no concierge são processadas pela Anthropic, o fornecedor do modelo de IA, apenas para gerar a resposta. Não escreva dados sensíveis no concierge." },
      { title: "Fornecedores", text: "O site está alojado na Vercel. Os pedidos são entregues por email através da Resend. Ambos tratam dados apenas por nossa conta." },
      { title: "Cookies", text: "Este site não usa cookies de publicidade nem de seguimento." },
      { title: "Durante quanto tempo", text: "Guardamos os pedidos enquanto forem necessários para lhe responder e para cumprir obrigações legais." },
      { title: "Os seus direitos", text: `Pode pedir acesso, retificação ou eliminação dos seus dados escrevendo para ${site.email}. Pode também apresentar reclamação à CNPD.` },
    ];
  }
  return [
    { title: "Who we are", text: `COME (${site.legalNote}) is responsible for the data collected on this website. Contact: ${site.email}.` },
    { title: "What we collect", text: "Only what you send us in the enquiry form: name, email, phone if you give it, dates, number of guests and your message. If you use the concierge, the conversation only reaches us if you attach it to your enquiry." },
    { title: "Why", text: "To reply to your enquiry and prepare your experience. We do not use your data for advertising and we do not sell it." },
    { title: "Digital concierge", text: "What you write in the concierge is processed by Anthropic, the provider of the AI model, only to generate the reply. Please do not write sensitive information in the concierge." },
    { title: "Providers", text: "The website is hosted by Vercel. Enquiries are delivered by email through Resend. Both process data only on our behalf." },
    { title: "Cookies", text: "This website uses no advertising or tracking cookies." },
    { title: "How long", text: "We keep enquiries for as long as we need them to reply to you and to meet legal obligations." },
    { title: "Your rights", text: `You can ask to access, correct or delete your data by writing to ${site.email}. You can also complain to the Portuguese data protection authority (CNPD).` },
  ];
}
