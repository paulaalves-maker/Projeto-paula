# Especificação de Segurança — Depósito 14 (4 Planilhas Operacionais)

## Invariantes de Dados
1. **Identidade & Propriedade**: Todo documento em `/expiredItems/{itemId}`, `/importBatches/{batchId}` e `/itemExits/{exitId}` pertence ao usuário autenticado (`ownerId == request.auth.uid`), com verificação de e-mail (`request.auth.token.email_verified == true`).
2. **Integridade de Campos**: Nenhum campo não autorizado ("shadow field") é aceito na criação (`hasAll` + `hasOnly`) ou atualização (`affectedKeys().hasOnly(...)`).
3. **Imutabilidade**: `ownerId`, `createdAt`, `deposito`, `tipoPlanilha` e `origemCadastro` não podem ser alterados após a criação.
4. **Consistência entre Planilhas**: O campo `tipoPlanilha` deve pertencer ao conjunto `['vencidos', 'avariados', 'recebimentos_matriz', 'recebimentos_agroexpress']`, e toda saída em `/itemExits` deve herdar o mesmo `tipoPlanilha` do item pai (documentos legados sem `tipoPlanilha` correspondem a `'vencidos'`).
5. **Integridade Temporal**: `createdAt`, `updatedAt` e `recolhidoEm` devem corresponder estritamente a `request.time`.
6. **Limites Volumétricos**: Strings possuem limites explícitos de `.size()`, `saldoAtual` deve ser número `>= 0` e `<= 10000000`, e fotos em `/expiredItems/{itemId}/photos/{photoId}` ou `/itemExits/{exitId}/photos/{photoId}` aceitam somente `data:image/(jpeg|jpg|png|webp);base64,...` até 280.000 bytes (com `fotosCount` `<= 20` no documento pai). IDs de documentos respeitam `^[a-zA-Z0-9_\-]+$` com tamanho máximo de 128 caracteres.
7. **Escopo de Listagem & Master Gate de Fotos**: `allow list` em coleções raiz exige `resource.data.deposito == 'Depósito 14'` para usuário verificado por token (`email_verified == true`). Fotos de itens só podem ser lidas e criadas quando o item pai pertence a `Depósito 14` e possui `tipoPlanilha == 'avariados'`; fotos de saídas exigem que a saída pai em `/itemExits/{exitId}` pertença a `Depósito 14` com atualização atômica de `updatedAt == request.time`.

## Matriz de Ataques ("Dirty Dozen")
1. Usuário não autenticado tentando criar/ler/atualizar item -> `PERMISSION_DENIED`.
2. Usuário autenticado com `email_verified == false` tentando gravar -> `PERMISSION_DENIED`.
3. Criação com `ownerId` de outro usuário (Identity Spoofing) -> `PERMISSION_DENIED`.
4. Criação com campo fantasma (`isAdmin: true` ou `extra: 1`) -> `PERMISSION_DENIED`.
5. Criação com `createdAt` forjado pelo cliente diferente de `request.time` -> `PERMISSION_DENIED`.
6. Criação com `dataValidade` não-vazia fora do padrão `YYYY-MM-DD` -> `PERMISSION_DENIED`.
7. Criação com `saldoAtual` negativo (`-5`) ou string (`"10"`) -> `PERMISSION_DENIED`.
8. Criação com `descricao` acima de 200 caracteres (Resource Poisoning) -> `PERMISSION_DENIED`.
9. ID de documento inválido (ex: 200 chars ou caracteres inválidos) -> `PERMISSION_DENIED`.
10. Atualização tentando alterar `ownerId` ou `createdAt` -> `PERMISSION_DENIED`.
11. Atualização de usuário B em documento pertencente ao usuário A -> `PERMISSION_DENIED`.
12. Tentativa de anexar foto `image/svg+xml`, acima de 280KB, sem atualização atômica do pai ou em item de outra planilha que não `avariados` -> `PERMISSION_DENIED`.
