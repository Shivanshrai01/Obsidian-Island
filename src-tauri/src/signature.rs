use serde::Serialize;

const RAW_PAYLOAD: &[u8] =
    b"Obsidian Island | Created by Shivansh Rai (@Shivanshrai01) | github.com/Shivanshrai01/Obsidian-Island";
const PAYLOAD_LEN: usize = RAW_PAYLOAD.len();

const SEAL_KEY: [u8; 16] = [
    0x53, 0x68, 0x69, 0x76, 0x61, 0x6E, 0x73, 0x68, 0x52, 0x61, 0x69, 0x30, 0x31, 0xA7, 0x3C,
    0x9E,
];

const fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut i = 0;
    while i < bytes.len() {
        hash ^= bytes[i] as u64;
        hash = hash.wrapping_mul(0x100000001b3);
        i += 1;
    }
    hash
}

const fn encode_seal() -> [u8; PAYLOAD_LEN] {
    let mut out = [0u8; PAYLOAD_LEN];
    let mut i = 0;
    while i < PAYLOAD_LEN {
        let key_byte = SEAL_KEY[i % SEAL_KEY.len()] ^ ((i as u8).wrapping_mul(31));
        out[i] = RAW_PAYLOAD[i] ^ key_byte;
        i += 1;
    }
    out
}

const SEAL_DIGEST: u64 = fnv1a_64(RAW_PAYLOAD);

/// Obfuscated creator seal embedded in the compiled binary `.rdata` section.
#[used]
#[no_mangle]
pub static OBSIDIAN_CREATOR_SEAL: [u8; PAYLOAD_LEN] = encode_seal();

/// Plaintext PE-visible creator banner embedded in the compiled binary.
#[used]
#[no_mangle]
pub static OBSIDIAN_AUTHOR_BANNER: [u8; 36] = *b"OBSIDIAN_ISLAND_AUTHOR=Shivansh Rai\0";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatorSignature {
    pub author: String,
    pub handle: String,
    pub repo: String,
    pub fingerprint: String,
    pub verified: bool,
}

fn decode_seal(sealed: &[u8]) -> Vec<u8> {
    sealed
        .iter()
        .enumerate()
        .map(|(i, &b)| {
            let key_byte = SEAL_KEY[i % SEAL_KEY.len()] ^ ((i as u8).wrapping_mul(31));
            b ^ key_byte
        })
        .collect()
}

fn verify_seal_bytes(sealed: &[u8]) -> bool {
    if sealed.len() != PAYLOAD_LEN {
        return false;
    }
    let decoded = decode_seal(sealed);
    fnv1a_64(&decoded) == SEAL_DIGEST && decoded.starts_with(b"Obsidian Island | Created by Shivansh Rai")
}

pub fn verify_creator_seal() -> bool {
    let seal_ptr = std::hint::black_box(&OBSIDIAN_CREATOR_SEAL);
    let banner_ptr = std::hint::black_box(&OBSIDIAN_AUTHOR_BANNER);
    verify_seal_bytes(seal_ptr) && banner_ptr.starts_with(b"OBSIDIAN_ISLAND_AUTHOR=Shivansh Rai")
}

#[tauri::command]
pub fn get_creator_signature() -> CreatorSignature {
    let seal_ptr = std::hint::black_box(&OBSIDIAN_CREATOR_SEAL);
    let verified = verify_creator_seal();
    let decoded = String::from_utf8(decode_seal(seal_ptr)).unwrap_or_default();
    let author = if decoded.contains("Shivansh Rai") {
        "Shivansh Rai".to_string()
    } else {
        String::new()
    };

    CreatorSignature {
        author,
        handle: "@Shivanshrai01".to_string(),
        repo: "https://github.com/Shivanshrai01/Obsidian-Island".to_string(),
        fingerprint: format!("FNV64-{:016X}", SEAL_DIGEST),
        verified,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creator_seal_decodes_and_verifies() {
        assert!(verify_creator_seal());
        let sig = get_creator_signature();
        assert!(sig.verified);
        assert_eq!(sig.author, "Shivansh Rai");
        assert_eq!(sig.handle, "@Shivanshrai01");
        assert!(sig.fingerprint.starts_with("FNV64-"));
        // Encoded seal in .rdata is XOR-obfuscated, not stored as raw plaintext.
        assert!(!OBSIDIAN_CREATOR_SEAL
            .windows(b"Shivansh Rai".len())
            .any(|w| w == b"Shivansh Rai"));
    }

    #[test]
    fn tampered_seal_fails_verification() {
        let mut tampered = OBSIDIAN_CREATOR_SEAL;
        tampered[30] ^= 0xFF;
        assert!(!verify_seal_bytes(&tampered));
    }
}
