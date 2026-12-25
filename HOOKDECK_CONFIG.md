# Hookdeck Configuration for MotionWeave

## Merchant Account
- **Merchant**: DTECH SOFTWARE LAB ENTERPRISE (shared with ClipWeave & Spacivo)
- **Flutterwave Webhook Sources**: 
  - LIVE: `https://hkdk.events/rvxd6w7zvy13sx`
  - TEST: `https://hkdk.events/ci67u61ic0a9za`

## Payment Reference Prefix
- **MotionWeave tx_ref prefix**: `motionweave_`
- Example: `motionweave_12345-uuid`

## Hookdeck Routing

### LIVE Configuration

#### 1. Update ClipWeave Filter (Existing)
**Connection**: `web_gyqpJAF2H4UY`

**Current Filter**:
```json
{"$not":{"data":{"tx_ref":{"$startsWith":"spacivo_"}}}}
```

**New Filter** (Updated to exclude both Spacivo AND MotionWeave):
```json
{
  "$and": [
    {"$not":{"data":{"tx_ref":{"$startsWith":"spacivo_"}}}},
    {"$not":{"data":{"tx_ref":{"$startsWith":"motionweave_"}}}}
  ]
}
```

**Destination**: `/api/payments/flutterwave/complete`

---

#### 2. Create MotionWeave Connection (New)
**Source**: LIVE Flutterwave (`https://hkdk.events/rvxd6w7zvy13sx`)

**Filter**:
```json
{"data":{"tx_ref":{"$startsWith":"motionweave_"}}}
```

**Destination**: `https://weavemotion.xyz/api/payments/flutterwave/complete`
(or `https://localhost:3000/api/payments/flutterwave/complete` for dev)

**Retry Policy**: Exponential, 30-second base, 10 attempts max

---

### TEST Configuration

#### 1. Update ClipWeave TEST Filter
**Connection**: `web_sGhZPbcdyfn8`
**Destination**: `des_5BEB6oZfk336`

**Current Filter**:
```json
{
  "$and": [
    {"$not":{"data":{"tx_ref":{"$startsWith":"spacivo_"}}}},
    {"$not":{"data":{"txRef":{"$startsWith":"spacivo_"}}}}
  ]
}
```

**New Filter** (Add MotionWeave exclusions):
```json
{
  "$and": [
    {"$not":{"data":{"tx_ref":{"$startsWith":"spacivo_"}}}},
    {"$not":{"data":{"txRef":{"$startsWith":"spacivo_"}}}},
    {"$not":{"data":{"tx_ref":{"$startsWith":"motionweave_"}}}},
    {"$not":{"data":{"txRef":{"$startsWith":"motionweave_"}}}}
  ]
}
```

---

#### 2. Create MotionWeave TEST Connection (New)
**Source**: TEST Flutterwave (`https://hkdk.events/ci67u61ic0a9za`)

**Filter**:
```json
{
  "$or": [
    {"data":{"tx_ref":{"$startsWith":"motionweave_"}}},
    {"data":{"txRef":{"$startsWith":"motionweave_"}}}
  ]
}
```

**Destination**: `https://localhost:3000/api/payments/flutterwave/test/complete` (dev)

**Retry Policy**: Exponential, 30-second base, 10 attempts max

---

## Setup Steps

### Via Hookdeck Dashboard:

1. Go to **Connections** → Find `web_gyqpJAF2H4UY` (ClipWeave LIVE)
2. Click **Edit** → Update filter to include MotionWeave exclusion
3. Create **New Connection**:
   - Name: `MotionWeave LIVE`
   - Source: Flutterwave LIVE
   - Filter: `motionweave_` prefix
   - Destination: MotionWeave endpoint
4. Repeat for TEST

### Via Hookdeck API:

```bash
# Update ClipWeave LIVE filter
curl -X PUT https://api.hookdeck.com/connections/web_gyqpJAF2H4UY \
  -H "Authorization: Bearer $HOOKDECK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "filters": [{
      "$and": [
        {"$not":{"data":{"tx_ref":{"$startsWith":"spacivo_"}}}},
        {"$not":{"data":{"tx_ref":{"$startsWith":"motionweave_"}}}}
      ]
    }]
  }'

# Create MotionWeave LIVE connection
curl -X POST https://api.hookdeck.com/connections \
  -H "Authorization: Bearer $HOOKDECK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "MotionWeave LIVE",
    "source_id": "src_flutterwave_live",
    "destination_id": "des_motionweave_live",
    "filters": [{
      "data": {"tx_ref": {"$startsWith": "motionweave_"}}
    }]
  }'
```

---

## Environment Variables

Add to `motion-graphics-studio/.env`:

```env
# Payment - Flutterwave (shared with ClipWeave)
FLUTTERWAVE_SECRET_KEY_LIVE=<same as ClipWeave>
FLUTTERWAVE_WEBHOOK_SECRET_HASH_LIVE=<same as ClipWeave>
FLUTTERWAVE_SECRET_KEY_TEST=<same as ClipWeave>
FLUTTERWAVE_WEBHOOK_SECRET_HASH_TEST=<same as ClipWeave>

# Hookdeck (optional - for verification)
HOOKDECK_WEBHOOK_SECRET=<from Hookdeck dashboard>
```

---

## Payment Flow

**When user tops up credits in MotionWeave:**

1. Frontend calls `/api/payments/flutterwave`
2. Backend creates order with `tx_ref = "motionweave_<uuid>"`
3. User redirected to Flutterwave payment page
4. Flutterwave sends webhook to Hookdeck
5. Hookdeck filters by `tx_ref` prefix
6. Routes `motionweave_*` → MotionWeave endpoint
7. MotionWeave API validates & credits wallet

---

## Verification

After setup, test with:

```bash
# TEST payment (MotionWeave)
curl -X POST https://localhost:3000/api/payments/flutterwave/test \
  -H "Content-Type: application/json" \
  -d '{"email":"test@motionweave.app"}'
```

Should create an order with `tx_ref` starting with `motionweave_`.

---

## Handoff Notes

- **Shared Merchant**: One Flutterwave account for all three products
- **Shared Wallet**: Users can use credits across ClipWeave, MotionWeave, Spacivo
- **Separated by tx_ref prefix**: Each product's transactions routed independently
- **Flutterwave environment keys**: Shared (LIVE/TEST)
- **Hookdeck filters**: Updated to route correctly per product

---

**Last Updated**: 2026-12-25
