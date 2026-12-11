# Quint モデルから生成する TypeScript 型定義の例

Quint のモデル定義から TypeScript の型定義を生成する入出力の 1 例を示す。

## Quint モデル (`ordering.qnt`)

```quint
module ordering {
  type ProductId = str
  type OrderId = str
  type CustomerId = str
  type OrderLine = { productId: ProductId, quantity: int }
  type OrderDetail = { customerId: CustomerId, lines: List[OrderLine], total: int }

  /// @aggregate-root
  type Order =
    | Placed(OrderDetail)
    | Paid(OrderDetail)
    | Shipped(OrderDetail)
    | Cancelled({ detail: OrderDetail, refund: int })

  /// @aggregate-root
  type Product = { price: int, available: int, reserved: int }

  type RejectReason =
    | DuplicateOrder | EmptyOrder | InsufficientStock(Set[ProductId])
    | OrderNotFound | AmountMismatch({ expected: int, actual: int }) | InvalidTransition
  type Result = Ok | Rejected(RejectReason)

  /// @aggregate-state
  var orders: OrderId -> Order
  /// @aggregate-state
  var products: ProductId -> Product
  /// @action-result
  var lastResult: Result

  action reject(r: RejectReason): bool = all {
    orders' = orders, products' = products, lastResult' = Rejected(r),
  }

  action payOrder(orderId: OrderId, amount: int): bool =
    if (not(orders.keys().contains(orderId))) reject(OrderNotFound)
    else match orders.get(orderId) {
      | Placed(detail) =>
        if (amount != detail.total) reject(AmountMismatch({ expected: detail.total, actual: amount }))
        else all { orders' = orders.set(orderId, Paid(detail)), products' = products, lastResult' = Ok }
      | _ => reject(InvalidTransition)
    }

  action step = any {
    { nondet orderId = ORDER_IDS.oneOf()
      nondet customerId = CUSTOMERS.oneOf()
      nondet lines = LINES.allListsUpTo(2).oneOf()
      placeOrder(orderId, customerId, lines) },
    { nondet orderId = ORDER_IDS.oneOf()
      nondet amount = orders.keys().map(id => detailOf(orders.get(id)).total).union(Set(1)).oneOf()
      payOrder(orderId, amount) },
    // shipOrder, cancelOrder likewise
  }

  val stockIsNeverNegative = PRODUCTS.forall(p => products.get(p).available >= 0 and products.get(p).reserved >= 0)
}
```

## 生成される TypeScript (`types.ts`)

```ts
// Generated from ./ordering.qnt. DO NOT EDIT.
// @ts-nocheck
import type { ActionImpl, ActionSpec, Repository } from "./runtime"

// types: the spec's `type`s
export type ProductId = string
export type OrderId = string
export type CustomerId = string
export type OrderLine = { readonly productId: ProductId; readonly quantity: bigint }
export type OrderDetail = { readonly customerId: CustomerId; readonly lines: ReadonlyArray<OrderLine>; readonly total: bigint }
export type OrderPlaced = { readonly tag: "Placed"; readonly value: OrderDetail }
export type OrderPaid = { readonly tag: "Paid"; readonly value: OrderDetail }
export type OrderShipped = { readonly tag: "Shipped"; readonly value: OrderDetail }
export type OrderCancelled = { readonly tag: "Cancelled"; readonly value: { readonly detail: OrderDetail; readonly refund: bigint } }
/** 集約ルート */
export type Order = OrderPlaced | OrderPaid | OrderShipped | OrderCancelled
/** 集約ルート */
export type Product = { readonly price: bigint; readonly available: bigint; readonly reserved: bigint }
export type RejectReasonAmountMismatch = { readonly tag: "AmountMismatch"; readonly value: { readonly expected: bigint; readonly actual: bigint } }
export type RejectReason = RejectReasonDuplicateOrder | RejectReasonEmptyOrder | /* … */ RejectReasonInvalidTransition

// actions: one per action called from step
export type PayOrderInput = { readonly orderId: OrderId; readonly amount: bigint }
export type PayOrderAction = ActionSpec<PayOrderInput, RejectReason>
// PlaceOrder…, ShipOrder…, CancelOrder… likewise

export type OrderingActions = {
  readonly placeOrder: ActionImpl<PlaceOrderAction>
  readonly payOrder: ActionImpl<PayOrderAction>
  readonly shipOrder: ActionImpl<ShipOrderAction>
  readonly cancelOrder: ActionImpl<CancelOrderAction>
}

// domain: one Repository per @aggregate-state var (the DB variable)
export type OrderingRepositories = {
  readonly orders: Repository<OrderId, Order>
  readonly products: Repository<ProductId, Product>
}

// mbt: the type argument of executeMbt
export type OrderingMbt = { readonly actions: OrderingActions; readonly repositories: OrderingRepositories }
```
