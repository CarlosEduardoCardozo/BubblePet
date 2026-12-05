/**
 * O banco devolve no máximo 1000 linhas por consulta e corta o resto sem
 * avisar. Aqui a consulta é repetida de 1000 em 1000 até acabar.
 *
 * A consulta precisa de uma ordem que não empate (termine em `.order("id")`):
 * com empate, o banco pode trocar a ordem entre uma página e outra e uma
 * linha some ou aparece duas vezes. Vários agendamentos no mesmo horário
 * empatam em `inicio`, por exemplo.
 */
const PAGINA = 1000;

type Resposta<T> = { data: T[] | null; error: { message: string } | null };

export async function todasAsLinhas<T>(
  montar: (de: number, ate: number) => PromiseLike<Resposta<T>>
): Promise<{ data: T[]; error: { message: string } | null }> {
  const linhas: T[] = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar(de, de + PAGINA - 1);
    if (error) return { data: linhas, error };
    linhas.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGINA) return { data: linhas, error: null };
  }
}
