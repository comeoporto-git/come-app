/**
 * Admin information architecture: one place for the sidebar and the page
 * header. Each sidebar entry is a "section"; sections with more than one page
 * show those pages as tabs in the page header. URLs are unchanged — pages
 * that used to be separate menu items are now tabs of the section they
 * belong to.
 */

export type AdminTab = {
  label: string;
  href: string;
  /** Match the href exactly (otherwise sub-paths match too). */
  exact?: boolean;
  /** Extra path prefixes that belong to this tab (detail pages, sub-pages). */
  also?: string[];
};

export type AdminIcon =
  | "home" | "inbox" | "tasks" | "calendar" | "tag" | "sparkle" | "store" | "users"
  | "receipt" | "bank" | "chart" | "image" | "book" | "team" | "settings";

export type AdminSection = {
  label: string;
  icon: AdminIcon;
  /** One line under the title in the page header. */
  description?: string;
  /** Where the sidebar link goes (usually the first tab). */
  href: string;
  tabs: AdminTab[];
};

export type AdminGroup = { group: string | null; sections: AdminSection[] };

export const ADMIN_NAV: AdminGroup[] = [
  {
    group: null,
    sections: [
      {
        label: "Início",
        icon: "home",
        description: "O que precisa de atenção hoje",
        href: "/admin",
        tabs: [{ label: "Início", href: "/admin", exact: true }],
      },
      {
        label: "Caixa de entrada",
        icon: "inbox",
        description: "O AI lê os emails e prepara respostas, vendas e despesas para aprovares",
        href: "/admin/inbox",
        tabs: [{ label: "Caixa de entrada", href: "/admin/inbox" }],
      },
      {
        label: "Tarefas",
        icon: "tasks",
        description: "Tarefas gerais e dos serviços do António, Manel e Bernardo",
        href: "/admin/tarefas",
        tabs: [{ label: "Tarefas", href: "/admin/tarefas" }],
      },
    ],
  },
  {
    group: "Operações",
    sections: [
      {
        label: "Serviços",
        icon: "calendar",
        description: "Agenda de serviços e o que falta preparar",
        href: "/admin/servicos",
        tabs: [
          { label: "Agenda", href: "/admin/servicos", also: ["/guide/tours"] },
          { label: "Por completar", href: "/admin/gestao-servicos", exact: true },
          { label: "Novo serviço", href: "/admin/gestao-servicos/novo" },
        ],
      },
      {
        label: "Catálogo e preços",
        icon: "tag",
        description: "Produtos, preços por ano e calculadora para propostas",
        href: "/admin/produtos",
        tabs: [
          { label: "Produtos", href: "/admin/produtos" },
          { label: "Tabela de preços", href: "/admin/precos" },
          { label: "Calculadora", href: "/admin/calculadora" },
        ],
      },
      {
        label: "Eventos",
        icon: "sparkle",
        description: "Orçamentos de eventos e preços de material",
        href: "/admin/orcamentos",
        tabs: [
          { label: "Orçamentos", href: "/admin/orcamentos" },
          { label: "Preços de material", href: "/admin/orcamentos/precos" },
        ],
      },
      {
        label: "Fornecedores",
        icon: "store",
        description: "Restaurantes, produtores e parceiros",
        href: "/admin/fornecedores",
        tabs: [{ label: "Fornecedores", href: "/admin/fornecedores" }],
      },
    ],
  },
  {
    group: "Vendas",
    sections: [
      {
        label: "CRM",
        icon: "users",
        description: "Pipeline, clientes e acompanhamento comercial",
        href: "/admin/crm",
        tabs: [
          { label: "Pipeline", href: "/admin/crm", exact: true, also: ["/admin/crm/accounts"] },
          { label: "Ações da semana", href: "/admin/crm/weekly" },
          { label: "Prospeção", href: "/admin/crm/prospecting" },
          { label: "Clientes", href: "/admin/crm/clients" },
          { label: "Contactos", href: "/admin/crm/contacts" },
          { label: "Google Contacts", href: "/admin/crm/google-contacts" },
        ],
      },
    ],
  },
  {
    group: "Finanças",
    sections: [
      {
        label: "Faturas e pagamentos",
        icon: "receipt",
        description: "Tudo o que falta faturar, receber ou pagar",
        href: "/admin/em-falta",
        tabs: [
          { label: "Resumo", href: "/admin/em-falta" },
          { label: "Faturar a clientes", href: "/admin/faturas-clientes" },
          { label: "Faturas de fornecedores", href: "/admin/invoices" },
          { label: "Honorários", href: "/admin/honorarios" },
          { label: "Transferências a guias", href: "/admin/transferencias" },
        ],
      },
      {
        label: "Banco e movimentos",
        icon: "bank",
        description: "Movimentos, reconciliação bancária e contas",
        href: "/admin/reconciliation",
        tabs: [
          { label: "Reconciliação", href: "/admin/reconciliation" },
          { label: "Despesas e receitas", href: "/admin/transacoes" },
          { label: "Despesas dos sócios", href: "/admin/socios" },
          { label: "Contas bancárias", href: "/admin/banco" },
        ],
      },
      {
        label: "Relatórios",
        icon: "chart",
        description: "Receita, margens e desempenho por serviço",
        href: "/admin/analytics",
        tabs: [{ label: "Relatórios", href: "/admin/analytics" }],
      },
    ],
  },
  {
    group: "Marketing",
    sections: [
      {
        label: "Redes sociais",
        icon: "image",
        description: "Fotos, textos e calendário de publicações",
        href: "/admin/social",
        tabs: [
          { label: "Visão geral", href: "/admin/social", exact: true, also: ["/admin/social/connect"] },
          { label: "Fotos", href: "/admin/social/photos" },
          { label: "Textos", href: "/admin/social/posts" },
          { label: "Calendário", href: "/admin/social/calendar" },
          { label: "Desempenho", href: "/admin/social/analytics" },
        ],
      },
    ],
  },
  {
    group: "Empresa",
    sections: [
      {
        label: "Guia da empresa",
        icon: "book",
        description: "Como trabalhamos: processos, marca e contactos",
        href: "/admin/guia",
        tabs: [{ label: "Guia da empresa", href: "/admin/guia" }],
      },
      {
        label: "Equipa e acessos",
        icon: "team",
        description: "Pessoas, contas de acesso e permissões",
        href: "/admin/equipa",
        tabs: [
          { label: "Equipa", href: "/admin/equipa" },
          { label: "Utilizadores", href: "/admin/users" },
          { label: "Permissões", href: "/admin/permissoes" },
        ],
      },
      {
        label: "Configurações",
        icon: "settings",
        description: "Regras de negócio usadas pelo COME AI e pela aplicação",
        href: "/admin/configuracoes",
        tabs: [{ label: "Configurações", href: "/admin/configuracoes" }],
      },
    ],
  },
];

function tabMatches(tab: AdminTab, pathname: string): number {
  // Returns the length of the matched prefix (longest match wins), 0 if none.
  const prefixes = [tab.href, ...(tab.also ?? [])];
  let best = 0;
  for (const p of prefixes) {
    const exact = p === tab.href && tab.exact;
    if (pathname === p) best = Math.max(best, p.length + 1);
    else if (!exact && pathname.startsWith(p + "/")) best = Math.max(best, p.length);
  }
  return best;
}

/** The section and tab for a path: the tab with the longest matching prefix. */
export function findAdminLocation(pathname: string): { group: string | null; section: AdminSection; tab: AdminTab } | null {
  let found: { group: string | null; section: AdminSection; tab: AdminTab } | null = null;
  let bestLen = 0;
  for (const g of ADMIN_NAV) {
    for (const section of g.sections) {
      for (const tab of section.tabs) {
        const len = tabMatches(tab, pathname);
        if (len > bestLen) {
          bestLen = len;
          found = { group: g.group, section, tab };
        }
      }
    }
  }
  return found;
}
