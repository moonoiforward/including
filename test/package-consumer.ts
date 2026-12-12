import { combining, including, type IIncludingParam } from "including";

const config: IIncludingParam = { list: [] };
const result = including(config);
// Callers index and map the result without casts.
void result.then((data) => data.users.map((user: { id: number }) => user.id));
void combining({ id: 1 }, { includes: [] });
