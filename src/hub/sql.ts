/** StoreHub 안의 SQLite 를 짧게 쓰게 해 준다 */
export class Sql {
  constructor(private readonly storage: SqlStorage) {}

  /** 모든 줄 */
  all<T>(query: string, ...values: SqlStorageValue[]): T[] {
    return this.storage.exec(query, ...values).toArray() as unknown as T[]
  }
  /** 첫 줄. 없으면 null */
  one<T>(query: string, ...values: SqlStorageValue[]): T | null {
    return this.all<T>(query, ...values)[0] ?? null
  }
  /** 바꾸기만 한다 */
  run(query: string, ...values: SqlStorageValue[]): void {
    this.storage.exec(query, ...values).toArray()
  }
  /** 한 줄 넣기. 칸 이름 = 값 */
  insert(table: string, row: Record<string, SqlStorageValue>): void {
    const columns = Object.keys(row)
    this.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(row))
  }
  /** 몇 칸 바꾸기. where 는 { 칸: 값 } 하나 */
  update(table: string, where: Record<string, SqlStorageValue>, change: Record<string, SqlStorageValue>): void {
    const [[key, id]] = Object.entries(where) as [[string, SqlStorageValue]]
    this.run(`UPDATE ${table} SET ${Object.keys(change).map(c => `${c} = ?`).join(', ')} WHERE ${key} = ?`, ...Object.values(change), id)
  }
}
