-- Guia: quando a data pedida não está livre, propor UMA só data alternativa.
UPDATE company_guide
SET content = 'Se a data ou hora pedida não estiver livre, propor UMA só alternativa — a data mais próxima disponível ("We can offer this tour on the 26th of May, would this work for you?") — em vez de só dizer que não há disponibilidade. Nunca sugerir várias datas no mesmo email; se o cliente recusar, propor a seguinte.',
    updated_at = now()
WHERE title = 'Propor alternativa em vez de recusar';

UPDATE company_guide
SET content = replace(content, 'pedido de desculpa curto, datas alternativas e a informação em falta', 'pedido de desculpa curto, uma data alternativa e a informação em falta'),
    updated_at = now()
WHERE title = 'Não justificar o preço quando não foi perguntado';
