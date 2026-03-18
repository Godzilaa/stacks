;; summarizer.clar
;; Paid API credits contract for autonomous agent usage.
;;
;; This contract is compatible with the current Clarinet.toml setup:
;; - Clarity 4
;; - testnet requirement includes sbtc-deposit contract id
;;
;; Settlement to an external token/deposit contract can be wired once the
;; exact callable interface is finalized. For now, this contract securely
;; tracks purchased credits and consumption for API access control.

(define-constant SBTC_DEPOSIT_CONTRACT 'SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-deposit)

(define-constant ERR_INVALID_AMOUNT (err u1000))
(define-constant ERR_INSUFFICIENT_CREDITS (err u1001))
(define-constant ERR_NOT_AUTHORIZED (err u1002))

(define-data-var owner principal tx-sender)
(define-data-var total-credits-sold uint u0)
(define-data-var total-credits-consumed uint u0)

(define-map credits
  principal
  uint
)

(define-private (emit-payment (payer principal) (amount uint))
  (print {
    event: "PaymentRecorded",
    payer: payer,
    amount: amount,
    integration: SBTC_DEPOSIT_CONTRACT,
    timestamp: burn-block-height,
  })
)

(define-private (emit-consumption (user principal) (amount uint))
  (print {
    event: "CreditsConsumed",
    user: user,
    amount: amount,
    timestamp: burn-block-height,
  })
)

;; Buy credits for this paid API.
;; `amount` is interpreted as credit units.
(define-public (pay-for-service (amount uint))
  (begin
    (asserts! (> amount u0) ERR_INVALID_AMOUNT)
    (let (
        (sender tx-sender)
        (current (default-to u0 (map-get? credits tx-sender)))
      )
      (begin
        (map-set credits sender (+ current amount))
        (var-set total-credits-sold (+ (var-get total-credits-sold) amount))
        (emit-payment sender amount)
        (ok true)
      )
    )
  )
)

;; Consume credits during API execution.
(define-public (consume-credits (amount uint))
  (let (
      (sender tx-sender)
      (current (default-to u0 (map-get? credits tx-sender)))
    )
    (begin
      (asserts! (> amount u0) ERR_INVALID_AMOUNT)
      (asserts! (>= current amount) ERR_INSUFFICIENT_CREDITS)
      (map-set credits sender (- current amount))
      (var-set total-credits-consumed (+ (var-get total-credits-consumed) amount))
      (emit-consumption sender amount)
      (ok true)
    )
  )
)

;; Optional admin credit grant for testing / support.
(define-public (grant-credits (user principal) (amount uint))
  (begin
    (asserts! (is-eq tx-sender (var-get owner)) ERR_NOT_AUTHORIZED)
    (asserts! (> amount u0) ERR_INVALID_AMOUNT)
    (map-set credits user (+ (default-to u0 (map-get? credits user)) amount))
    (var-set total-credits-sold (+ (var-get total-credits-sold) amount))
    (ok true)
  )
)

(define-read-only (get-credits (user principal))
  (default-to u0 (map-get? credits user))
)

(define-read-only (get-owner)
  (var-get owner)
)

(define-read-only (get-totals)
  {
    sold: (var-get total-credits-sold),
    consumed: (var-get total-credits-consumed),
    outstanding: (- (var-get total-credits-sold) (var-get total-credits-consumed)),
  }
)

(define-read-only (get-integration-target)
  SBTC_DEPOSIT_CONTRACT
)
