---
name: typescript-best-practices
description: ".ts / .tsx ファイルの読み書きに適用する TypeScript の型設計・境界バリデーション・テスト・テレメトリのベストプラクティス。"
---

# TypeScript ベストプラクティス（TypeScript Best Practices）

`.ts` または `.tsx` ファイルを読む・編集するときに適用する。まず `~/.agents/references/principles/type-system-discipline.md`（型システムの規律）を適用する。基盤となる原則は言語非依存であり、`~/.agents/references/principles/type-system-discipline.md` および `~/.agents/references/principles/boundary-discipline.md` を参照する。

## ルール一覧

| ルール | 要約 |
|------|---------|
| 判別可能ユニオン（Discriminated unions） | `kind` などのリテラル判別子でバリアントをモデル化し、あり得ない状態を表現不可能にする。オプショナルフィールドの寄せ集めを使わない。 |
| ブランド型（Branded types） | `& { readonly __brand: "X" }` でプリミティブにブランドを付け、取り違えを防ぐ。境界で一度だけ検証する。ブランド付与は `as` ではなく検証を行う型ガード（`input is AgentId`）から得る。 |
| 構成的モデリング（Constructive modeling） | 不正な値を構築できない構造で型を組む。非空配列は `[T, ...T[]]`、偶数長は `[T, T][]`、範囲は `start` と `duration` の組にする。実行時ガードや篩型（refinement types）頼みにしない。 |
| 最も単純な全域型（Simplest total type） | すべての操作が全域（total）に保たれる間は `T[]` のままにする。緩い型のせいで `!`、キャスト、「起きないはず」の `throw` が必要になる箇所に限り `NonEmpty<T>` へ強化する。 |
| `any` より `unknown` | 外部データは常に `unknown` とする。 |
| 手書きガードよりスキーマ | プロパティを 1 つずつ調べる型ガードを手書きする前に、リポジトリの実行時スキーマライブラリを使い、`z.infer` のようにスキーマから型を推論する。 |
| `as` キャスト禁止 | すべての `as` は潜在的な実行時クラッシュである。キャストは検証済みの後に限る。 |
| 絞り込みの優先順位（Narrowing hierarchy） | 判別子 `switch` > `in` 演算子 > `typeof`/`instanceof` > ユーザー定義型ガード > `as`。 |
| 型ガード（Type guards） | 主張を実際に検証しなければならない。嘘をつく型ガードは「安全に見える名前」の裏にバグを隠すため `as` より悪い。命名は `isX` または `hasX` とする。 |
| 網羅性チェック（Exhaustiveness） | `default` 節に `const _exhaustive: never = x;` を書き、新しいバリアントが追加されたときにコンパイルエラーにする。 |
| `as` より `satisfies` | リテラル型を広げずに値を検証する。 |
| 境界バリデーション（Boundary validation） | データが入ってくる境界で名前付きドメイン型へパースする。`Record<string, unknown>` はパース地点で止める。内部では型を信頼する（`~/.agents/references/principles/boundary-discipline.md` を参照）。 |
| スキーマ由来の型（Schema-derived types） | 新しい interface を宣言する前に、`Pick`/`Omit`/`Parameters`/`ReturnType`/`Awaited`/`typeof` を使う。 |
| オブジェクト引数（Object args） | 位置引数ではなくオブジェクトで渡し、引数順を自己文書化する。ホットパス（フレームごとの描画、トークナイザ、パーサ）では省略する。 |
| 実物テスト（Real tests） | 実行できるものをモックしない。リーク・解放チェック付きのフレームワーク標準テストプリミティブを使い、UI は動作するビルドで検証する。ローカル実行できないものだけをモックする。 |
| 構造化テレメトリ（Structured telemetry） | ID からデバッグできる十分な文脈を持つ構造化ロガーを使う。出荷コードに `console.log` を残さない。 |

## パターンと具体例

### ブランド型（Branded types）

プリミティブにブランドを付けて取り違えを防ぐ。境界で一度だけ検証し、下流のコードはその型を信頼する。`readonly __brand: 'X'` の形に統一し、独自規約を作らない。

```ts
type AgentId = string & { readonly __brand: "AgentId" };

function isAgentId(input: string): input is AgentId {
  return isUUID(input);
}

function parseAgentId(input: string): AgentId {
  if (!isAgentId(input)) throw new Error(`Invalid agent id: ${input}`);
  return input;
}

function focusAgent(id: AgentId): void {
  /* input は検証済みとして信頼する */
}
```

### 判別可能ユニオン（Discriminated unions）

すべてのバリアントが共通の判別子フィールド名（`kind`, `type`, `tag` のいずれか 1 つに統一）を持ち、各バリアントの値を一意にすることで、矛盾する状態の組み合わせを表現不可能にする。

```ts
// 悪い例: 真偽値 + オプショナルは矛盾する状態を許す
type DiffState = { loading: boolean; diff?: GitDiff; error?: string };

// 良い例: 正当な状態しか存在できない
type DiffState =
  | { kind: "loading" }
  | { kind: "ready"; diff: GitDiff }
  | { kind: "error"; error: string };
```

### 構成的モデリング（Constructive modeling）

緩い型を実行時チェックで縛るのではなく、正当な部品だけから型を組み立てる。

非空配列は可変長タプルで表す。通常の `T[]` が入ってきたら境界で一度だけ型ガードで絞り込み、その事実を型に載せて運ぶ。

```ts
type NonEmpty<T> = [T, ...T[]];

// 悪い例: T[] と長さチェックを呼び出しごとに繰り返す
function pickWinner(entries: string[]): string {
  if (entries.length === 0) throw new Error("no entries");
  return entries[Math.floor(Math.random() * entries.length)];
}

// 良い例: 空の値が型として存在できない
function pickWinner(entries: NonEmpty<string>): string {
  return entries[Math.floor(Math.random() * entries.length)];
}

const isNonEmpty = <T>(arr: T[]): arr is NonEmpty<T> => arr.length > 0;
```

偶数長はペアの配列で表し、時間範囲は開始時刻と長さで表す。

```ts
type Pairs<T> = [T, T][];

// 悪い例: コメントで不変条件を保持している
type TimeRange = { start: Date; end: Date }; // start <= end

// 良い例: 負の範囲が書けず、必要に応じて end を導出する
type TimeRange = { start: Date; durationMs: number };
```

`durationMs` は通常の `number` のままでよい。生の数値と取り違える恐れがあるときにだけブランド化し、反射的にブランド化しない。不正な状態を構築できない表現を選び、必要な読み取り手段（`pairs.flat()` や `rangeEnd()` ヘルパー）をその上に載せる。

### 最も単純な全域型（Simplest total type）

すべてを強化しない。すべての操作が全域であれば `T[]` のまま保つ。

```ts
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0); // [] は 0 なので問題ない
```

緩い型のせいで利用箇所に嘘（`!`, `arr[0] as T`, 「起きないはず」の `throw`）が生まれるときに型を強化する（あるいは戻り値を `Session | undefined` に弱めて全域にする）。

```ts
// 悪い例: 部分性をコンパイラから隠している
function newestSession(sessions: Session[]): Session {
  return sessions.at(0)!;
}

// 良い例: 入力を強化し、非 null アサーションを消す
function newestSession(sessions: NonEmpty<Session>): Session {
  return sessions[0];
}
```

### `any` より `unknown`

外部データ（RPC ペイロード、`JSON.parse`、`postMessage`、IPC、ファイル内容、環境変数、データベース結果）は常に `unknown` で受け取り、使う前に絞り込む。

```ts
// 悪い例
function handle(input: any) {
  return input.foo.bar;
}

// 良い例
function handle(input: unknown) {
  if (typeof input === "object" && input !== null && "foo" in input) {
    // 絞り込み済み。コンパイラがアクセスを検証する
  }
}
```

### 手書きガードよりスキーマ（Schemas before hand-rolled guards）

外部データに対してプロパティを 1 つずつ確認する型ガードを書く前に、リポジトリ既存の実行時スキーマライブラリとスキーマを探す。1 つのスキーマにバリデーションを所有させ、そこから TypeScript の型を導出する。スキーマ・重複する interface・型ガードを別々に保守してドリフトさせない。失敗が想定内の分岐なら `safeParse` を使う。1 つのガードのために新しいスキーマ依存を追加せず、コードベースがすでに信頼しているスキーマ体系を使う。

```ts
import { z } from "zod";

const UserSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["admin", "member"]),
});

type User = z.infer<typeof UserSchema>;

function parseUser(input: unknown): User {
  return UserSchema.parse(input);
}
```

### `as` キャスト禁止と型ガード・`satisfies`

型が先にある場合は、バリデータに証明すべき型を注釈する（例: `const userSchema: z.ZodType<User> = ...`）。これにより、型より弱い検証しか行わないバリデータはコンパイルエラーになる。

既存の `as` を取り除くときは、なぜ TypeScript が推論できないかを特定する。
- 判別子の欠如: 判別子を追加し、判別可能ユニオンへ切り替える。
- 広すぎる元の型（例: `Record<string, unknown>`）: 絞り込む。
- 型なしの境界: 構造を所有するスキーマでパースする（なければスキーマを追加する）。
- 本当に表現できない場合: ブランド型または `satisfies` を使う。

`satisfies` はリテラル型を広げずに型適合性を検証できる。

```ts
// 悪い例: リテラル型が string などに広がる
const config = { theme: "dark", cols: 3 } as Config;

// 良い例: 検証しつつリテラル型を保つ（config.theme は "dark"）
const config = { theme: "dark", cols: 3 } satisfies Config;
```

### 絞り込みの優先順位と網羅性チェック

絞り込みは次の優先順で選ぶ: (1) 判別可能ユニオンの `switch` / `if` → (2) `in` 演算子 → (3) `typeof` / `instanceof` → (4) ユーザー定義型ガード → (5) 検証後の `as`。

`switch` の `default` 節では判別子を `never` 型ローカル変数に代入する。値を返す `switch` では `return _exhaustive;`、文の `switch` では `void _exhaustive;` とする。

```ts
function area(s: Shape): number {
  switch (s.kind) {
    case "circle":
      return Math.PI * s.radius ** 2;
    case "rect":
      return s.width * s.height;
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
}
```

### 境界バリデーション・スキーマ由来の型・オブジェクト引数

- **境界バリデーション**: ワイヤーフォーマット（proto, JSON-RPC）は前方互換のため `ignoreUnknownFields` でパースする。永続化 JSON はバージョン付きブロブとし `try`/`catch` でパースする。コールチェーンの奥で再バリデーションしない。
- **スキーマ由来の型**: `.proto`、OpenAPI、GraphQL スキーマ、DB マイグレーションが構造を定義している場合、手書きの重複型を作らず生成型から `Pick`/`Omit` 等で導出する。
- **オブジェクト引数**: 引数を取り違えてもコンパイルが通ってしまう位置引数を避け、オブジェクト引数にして順序非依存かつ自己文書化する。ただしフレーム描画・トークナイザ・パーサなど割り当てコストが効くタイトループのホットパスでは使わない。
