#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Bytes, BytesN, Env,
};

const DOMAIN: &[u8] = b"tollgate/v1";
const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 7 * DAY;
const TTL_EXTEND: u32 = 30 * DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyRegistered = 1,
    NotRegistered = 2,
    PaymentUsed = 3,
    BelowPrice = 4,
    BadPrice = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Provider {
    pub recorder: Address,
    pub asset: Address,
    pub pay_to: Address,
    pub price: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Head {
    pub seq: u32,
    pub chain_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub provider: Address,
    pub seq: u32,
    pub payer: Address,
    pub payment_tx: BytesN<32>,
    pub request_hash: BytesN<32>,
    pub response_hash: BytesN<32>,
    pub nonce: BytesN<32>,
    pub amount: i128,
    pub prev: BytesN<32>,
    pub chain_hash: BytesN<32>,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Provider(Address),
    Head(Address),
    Receipt(BytesN<32>),
    Seq(Address, u32),
    Used(BytesN<32>),
}

#[contractevent]
pub struct Recorded {
    #[topic]
    pub provider: Address,
    #[topic]
    pub receipt_id: BytesN<32>,
    pub seq: u32,
    pub payer: Address,
    pub payment_tx: BytesN<32>,
    pub chain_hash: BytesN<32>,
}

#[contract]
pub struct Receipts;

#[contractimpl]
impl Receipts {
    /// The provider signs once. The recorder is the key the gateway signs record calls with,
    /// and it can be a different account from the one that gets paid.
    pub fn register(
        env: Env,
        provider: Address,
        recorder: Address,
        asset: Address,
        pay_to: Address,
        price: i128,
    ) -> Result<(), Error> {
        provider.require_auth();
        if price <= 0 {
            return Err(Error::BadPrice);
        }
        let key = Key::Provider(provider.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRegistered);
        }
        env.storage().persistent().set(
            &key,
            &Provider {
                recorder,
                asset,
                pay_to,
                price,
            },
        );
        env.storage().persistent().set(
            &Key::Head(provider),
            &Head {
                seq: 0,
                chain_hash: BytesN::from_array(&env, &[0; 32]),
            },
        );
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    pub fn set_recorder(env: Env, provider: Address, recorder: Address) -> Result<(), Error> {
        provider.require_auth();
        let key = Key::Provider(provider);
        let mut p: Provider = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::NotRegistered)?;
        p.recorder = recorder;
        env.storage().persistent().set(&key, &p);
        Ok(())
    }

    pub fn receipt_id(
        env: Env,
        payment_tx: BytesN<32>,
        request_hash: BytesN<32>,
        response_hash: BytesN<32>,
        nonce: BytesN<32>,
    ) -> BytesN<32> {
        let mut buf = Bytes::from_slice(&env, DOMAIN);
        buf.append(&payment_tx.into());
        buf.append(&request_hash.into());
        buf.append(&response_hash.into());
        buf.append(&nonce.into());
        env.crypto().sha256(&buf).into()
    }

    pub fn record(
        env: Env,
        provider: Address,
        payer: Address,
        payment_tx: BytesN<32>,
        request_hash: BytesN<32>,
        response_hash: BytesN<32>,
        nonce: BytesN<32>,
        amount: i128,
    ) -> Result<BytesN<32>, Error> {
        let p: Provider = env
            .storage()
            .persistent()
            .get(&Key::Provider(provider.clone()))
            .ok_or(Error::NotRegistered)?;
        p.recorder.require_auth();
        if amount < p.price {
            return Err(Error::BelowPrice);
        }
        let used_key = Key::Used(payment_tx.clone());
        if env.storage().persistent().has(&used_key) {
            return Err(Error::PaymentUsed);
        }

        let id = Self::receipt_id(
            env.clone(),
            payment_tx.clone(),
            request_hash.clone(),
            response_hash.clone(),
            nonce.clone(),
        );
        let head_key = Key::Head(provider.clone());
        let head: Head = env.storage().persistent().get(&head_key).unwrap();
        let seq = head.seq + 1;

        let mut link = Bytes::new(&env);
        link.append(&head.chain_hash.clone().into());
        link.append(&id.clone().into());
        let chain_hash: BytesN<32> = env.crypto().sha256(&link).into();

        let receipt = Receipt {
            provider: provider.clone(),
            seq,
            payer: payer.clone(),
            payment_tx: payment_tx.clone(),
            request_hash,
            response_hash,
            nonce,
            amount,
            prev: head.chain_hash,
            chain_hash: chain_hash.clone(),
            ledger: env.ledger().sequence(),
        };

        let store = env.storage().persistent();
        store.set(&Key::Receipt(id.clone()), &receipt);
        store.set(&Key::Seq(provider.clone(), seq), &id);
        store.set(&used_key, &id);
        store.set(
            &head_key,
            &Head {
                seq,
                chain_hash: chain_hash.clone(),
            },
        );
        for k in [
            Key::Receipt(id.clone()),
            Key::Seq(provider.clone(), seq),
            used_key,
            head_key,
            Key::Provider(provider.clone()),
        ] {
            store.extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
        }

        Recorded {
            provider,
            receipt_id: id.clone(),
            seq,
            payer,
            payment_tx,
            chain_hash,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn get(env: Env, receipt_id: BytesN<32>) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Receipt(receipt_id))
    }

    pub fn head(env: Env, provider: Address) -> Option<Head> {
        env.storage().persistent().get(&Key::Head(provider))
    }

    pub fn provider(env: Env, provider: Address) -> Option<Provider> {
        env.storage().persistent().get(&Key::Provider(provider))
    }

    pub fn by_seq(env: Env, provider: Address, seq: u32) -> Option<Receipt> {
        let id: BytesN<32> = env.storage().persistent().get(&Key::Seq(provider, seq))?;
        env.storage().persistent().get(&Key::Receipt(id))
    }

    pub fn payment_receipt(env: Env, payment_tx: BytesN<32>) -> Option<BytesN<32>> {
        env.storage().persistent().get(&Key::Used(payment_tx))
    }
}

#[cfg(test)]
mod test;
