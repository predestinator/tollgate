use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token, Address, Env, IntoVal,
};

struct Setup {
    env: Env,
    client: ReceiptsClient<'static>,
    provider: Address,
    recorder: Address,
    asset: Address,
    price: i128,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(Receipts, ());
    let client = ReceiptsClient::new(&env, &id);
    let provider = Address::generate(&env);
    let recorder = Address::generate(&env);
    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer).address();
    let price = 10_000; // 0.001 USDC
    client.register(&provider, &recorder, &asset, &provider, &price);
    Setup {
        env,
        client,
        provider,
        recorder,
        asset,
        price,
    }
}

fn h(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

fn record(s: &Setup, payer: &Address, tx: u8, n: u8) -> BytesN<32> {
    s.client.record(
        &s.provider,
        payer,
        &h(&s.env, tx),
        &h(&s.env, 0xa1),
        &h(&s.env, 0xb2),
        &h(&s.env, n),
        &s.price,
    )
}

#[test]
fn records_and_chains_receipts() {
    let s = setup();
    let payer = Address::generate(&s.env);
    let zero = BytesN::from_array(&s.env, &[0; 32]);

    let first = record(&s, &payer, 1, 1);
    let second = record(&s, &payer, 2, 2);

    let r1 = s.client.get(&first).unwrap();
    let r2 = s.client.get(&second).unwrap();
    assert_eq!(r1.seq, 1);
    assert_eq!(r2.seq, 2);
    assert_eq!(r1.prev, zero);

    let mut link = Bytes::new(&s.env);
    link.append(&zero.clone().into());
    link.append(&first.clone().into());
    let expect1: BytesN<32> = s.env.crypto().sha256(&link).into();
    assert_eq!(r1.chain_hash, expect1);
    assert_eq!(r2.prev, expect1);

    let head = s.client.head(&s.provider).unwrap();
    assert_eq!(head.seq, 2);
    assert_eq!(head.chain_hash, r2.chain_hash);
    assert_eq!(s.client.by_seq(&s.provider, &2).unwrap(), r2);
}

#[test]
fn receipt_id_matches_offchain_vector() {
    let s = setup();
    // sha256("tollgate/v1" || 01*32 || a1*32 || b2*32 || 03*32), computed with node crypto
    let id = s.client.receipt_id(
        &h(&s.env, 1),
        &h(&s.env, 0xa1),
        &h(&s.env, 0xb2),
        &h(&s.env, 3),
    );
    let want = "a3f4a45e9285decafc701afbd301c5ea3583b785948241b5e5ba9fd90ba15fa3";
    assert_eq!(id.to_array(), unhex(want));
}

fn unhex(s: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap();
    }
    out
}

#[test]
fn one_payment_backs_one_receipt() {
    let s = setup();
    let payer = Address::generate(&s.env);
    let id = record(&s, &payer, 7, 1);
    let again = s.client.try_record(
        &s.provider,
        &payer,
        &h(&s.env, 7),
        &h(&s.env, 0xcc),
        &h(&s.env, 0xdd),
        &h(&s.env, 9),
        &s.price,
    );
    assert_eq!(again, Err(Ok(Error::PaymentUsed)));
    assert_eq!(s.client.payment_receipt(&h(&s.env, 7)).unwrap(), id);
    assert_eq!(s.client.head(&s.provider).unwrap().seq, 1);
}

#[test]
fn rejects_underpayment() {
    let s = setup();
    let payer = Address::generate(&s.env);
    let r = s.client.try_record(
        &s.provider,
        &payer,
        &h(&s.env, 1),
        &h(&s.env, 2),
        &h(&s.env, 3),
        &h(&s.env, 4),
        &(s.price - 1),
    );
    assert_eq!(r, Err(Ok(Error::BelowPrice)));
}

#[test]
fn rejects_unregistered_provider() {
    let s = setup();
    let other = Address::generate(&s.env);
    let payer = Address::generate(&s.env);
    let r = s.client.try_record(
        &other,
        &payer,
        &h(&s.env, 1),
        &h(&s.env, 2),
        &h(&s.env, 3),
        &h(&s.env, 4),
        &s.price,
    );
    assert_eq!(r, Err(Ok(Error::NotRegistered)));
}

#[test]
fn only_the_recorder_can_record() {
    let env = Env::default();
    let id = env.register(Receipts, ());
    let client = ReceiptsClient::new(&env, &id);
    let provider = Address::generate(&env);
    let recorder = Address::generate(&env);
    let stranger = Address::generate(&env);
    let payer = Address::generate(&env);
    let asset = Address::generate(&env);
    env.mock_all_auths();
    client.register(&provider, &recorder, &asset, &provider, &100);

    let tx = h(&env, 1);
    let args = (
        &provider,
        &payer,
        &tx,
        &h(&env, 2),
        &h(&env, 3),
        &h(&env, 4),
        &100i128,
    );
    let res = client
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &id,
                fn_name: "record",
                args: args.into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_record(
            &provider,
            &payer,
            &tx,
            &h(&env, 2),
            &h(&env, 3),
            &h(&env, 4),
            &100,
        );
    assert!(res.is_err());
    assert!(client
        .get(&client.receipt_id(&tx, &h(&env, 2), &h(&env, 3), &h(&env, 4)))
        .is_none());
}

#[test]
fn providers_have_separate_chains() {
    let s = setup();
    let payer = Address::generate(&s.env);
    let other = Address::generate(&s.env);
    s.client
        .register(&other, &s.recorder, &s.asset, &other, &s.price);
    record(&s, &payer, 1, 1);
    s.client.record(
        &other,
        &payer,
        &h(&s.env, 2),
        &h(&s.env, 3),
        &h(&s.env, 4),
        &h(&s.env, 5),
        &s.price,
    );
    let a = s.client.by_seq(&other, &1).unwrap();
    assert_eq!(a.seq, 1);
    assert_eq!(a.prev, BytesN::from_array(&s.env, &[0; 32]));
    assert_eq!(s.client.head(&s.provider).unwrap().seq, 1);
}

#[test]
fn contract_never_holds_tokens() {
    let s = setup();
    let payer = Address::generate(&s.env);
    let tok = token::StellarAssetClient::new(&s.env, &s.asset);
    tok.mint(&payer, &1_000_000);
    token::Client::new(&s.env, &s.asset).transfer(&payer, &s.provider, &s.price);
    record(&s, &payer, 1, 1);
    let bal = token::Client::new(&s.env, &s.asset);
    assert_eq!(bal.balance(&s.client.address), 0);
    assert_eq!(bal.balance(&s.provider), s.price);
}

#[test]
fn register_twice_fails() {
    let s = setup();
    let r = s
        .client
        .try_register(&s.provider, &s.recorder, &s.asset, &s.provider, &s.price);
    assert_eq!(r, Err(Ok(Error::AlreadyRegistered)));
}
