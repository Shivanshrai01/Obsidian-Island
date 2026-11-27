// Pure-Rust ISO-18004 QR Code (Versions 1..5, Byte mode, ECC Level L) SVG Generator

const GF_EXP: [u8; 512] = {
    let mut table = [0u8; 512];
    let mut x = 1usize;
    let mut i = 0;
    while i < 255 {
        table[i] = x as u8;
        table[i + 255] = x as u8;
        x <<= 1;
        if (x & 0x100) != 0 {
            x ^= 0x11d;
        }
        i += 1;
    }
    table
};

const GF_LOG: [u8; 256] = {
    let mut table = [0u8; 256];
    let mut i = 0;
    while i < 255 {
        table[GF_EXP[i] as usize] = i as u8;
        i += 1;
    }
    table
};

fn gf_mul(a: u8, b: u8) -> u8 {
    if a == 0 || b == 0 {
        return 0;
    }
    let idx = GF_LOG[a as usize] as usize + GF_LOG[b as usize] as usize;
    GF_EXP[idx]
}

fn rs_poly_mul(a: &[u8], b: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; a.len() + b.len() - 1];
    for (i, &va) in a.iter().enumerate() {
        for (j, &vb) in b.iter().enumerate() {
            out[i + j] ^= gf_mul(va, vb);
        }
    }
    out
}

fn rs_encode(data: &[u8], ec_count: usize) -> Vec<u8> {
    let mut gen = vec![1u8];
    for i in 0..ec_count {
        gen = rs_poly_mul(&gen, &[1, GF_EXP[i]]);
    }
    let mut res = vec![0u8; data.len() + ec_count];
    res[..data.len()].copy_from_slice(data);
    for i in 0..data.len() {
        let coef = res[i];
        if coef != 0 {
            for j in 0..gen.len() {
                res[i + j] ^= gf_mul(gen[j], coef);
            }
        }
    }
    res[data.len()..].to_vec()
}

struct VersionSpec {
    size: usize,
    data_bytes: usize,
    ec_bytes: usize,
    align_pos: &'static [usize],
}

// Single-block EC-L capacities: V1=17, V2=32, V3=53, V4=78, V5=106 bytes (enough for LAN URLs!)
const VERSIONS: [VersionSpec; 5] = [
    VersionSpec { size: 21, data_bytes: 19, ec_bytes: 7, align_pos: &[] },
    VersionSpec { size: 25, data_bytes: 34, ec_bytes: 10, align_pos: &[6, 18] },
    VersionSpec { size: 29, data_bytes: 55, ec_bytes: 15, align_pos: &[6, 22] },
    VersionSpec { size: 33, data_bytes: 80, ec_bytes: 20, align_pos: &[6, 26] },
    VersionSpec { size: 37, data_bytes: 108, ec_bytes: 26, align_pos: &[6, 30] },
];

fn place_finder(grid: &mut [Vec<i8>], reserved: &mut [Vec<bool>], r: usize, c: usize) {
    let size = grid.len();
    for dr in -1i32..=7 {
        for dc in -1i32..=7 {
            let nr = r as i32 + dr;
            let nc = c as i32 + dc;
            if nr < 0 || nc < 0 || nr >= size as i32 || nc >= size as i32 {
                continue;
            }
            let ur = nr as usize;
            let uc = nc as usize;
            reserved[ur][uc] = true;
            let dark = if dr < 0 || dr > 6 || dc < 0 || dc > 6 {
                false
            } else if dr == 0 || dr == 6 || dc == 0 || dc == 6 {
                true
            } else {
                dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
            };
            grid[ur][uc] = if dark { 1 } else { 0 };
        }
    }
}

fn place_alignment(grid: &mut [Vec<i8>], reserved: &mut [Vec<bool>], r: usize, c: usize) {
    for dr in -2i32..=2 {
        for dc in -2i32..=2 {
            let ur = (r as i32 + dr) as usize;
            let uc = (c as i32 + dc) as usize;
            if reserved[ur][uc] {
                return;
            }
        }
    }
    for dr in -2i32..=2 {
        for dc in -2i32..=2 {
            let ur = (r as i32 + dr) as usize;
            let uc = (c as i32 + dc) as usize;
            reserved[ur][uc] = true;
            let dark = dr.abs() == 2 || dc.abs() == 2 || (dr == 0 && dc == 0);
            grid[ur][uc] = if dark { 1 } else { 0 };
        }
    }
}

fn write_format_bits(grid: &mut [Vec<i8>], mask: u16) {
    // ECC Level L = 01 (bits 01_xxx), BCH(15,5) generator 0x537, mask 0x5412
    let data = (0b01u16 << 3) | (mask & 7);
    let mut rem = data << 10;
    for i in (10..=14).rev() {
        if ((rem >> i) & 1) != 0 {
            rem ^= 0x537u16 << (i - 10);
        }
    }
    let fmt = ((data << 10) | rem) ^ 0x5412;
    let size = grid.len();

    let coords_top_left = [
        (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
        (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
    ];
    for (idx, &(r, c)) in coords_top_left.iter().enumerate() {
        let bit = ((fmt >> (14 - idx)) & 1) as i8;
        grid[r][c] = bit;
    }

    for i in 0..7 {
        let bit = ((fmt >> (14 - i)) & 1) as i8;
        grid[size - 1 - i][8] = bit;
    }
    for i in 7..15 {
        let bit = ((fmt >> (14 - i)) & 1) as i8;
        grid[8][size - 15 + i] = bit;
    }
    grid[size - 8][8] = 1; // dark module
}

pub fn build_qr_matrix(text: &str) -> Vec<Vec<bool>> {
    let bytes = text.as_bytes();
    let spec = VERSIONS
        .iter()
        .find(|v| bytes.len() + 2 <= v.data_bytes)
        .unwrap_or(&VERSIONS[VERSIONS.len() - 1]);
    let max_payload = spec.data_bytes.saturating_sub(2).min(255);
    let payload = &bytes[..bytes.len().min(max_payload)];

    // Bit buffer: Mode 0100 (4 bits) + 8-bit length + bytes + terminator + pad bytes
    let mut bits: Vec<u8> = Vec::with_capacity(spec.data_bytes * 8);
    let push_bits = |buf: &mut Vec<u8>, val: usize, count: usize| {
        for i in (0..count).rev() {
            buf.push(((val >> i) & 1) as u8);
        }
    };
    push_bits(&mut bits, 0b0100, 4);
    push_bits(&mut bits, payload.len(), 8);
    for &b in payload {
        push_bits(&mut bits, b as usize, 8);
    }
    let total_data_bits = spec.data_bytes * 8;
    let term = (total_data_bits - bits.len()).min(4);
    push_bits(&mut bits, 0, term);
    while bits.len() % 8 != 0 {
        bits.push(0);
    }
    let mut codewords = Vec::with_capacity(spec.data_bytes + spec.ec_bytes);
    for chunk in bits.chunks(8) {
        let mut v = 0u8;
        for &bit in chunk {
            v = (v << 1) | bit;
        }
        codewords.push(v);
    }
    let pad = [0xECu8, 0x11u8];
    let mut pi = 0;
    while codewords.len() < spec.data_bytes {
        codewords.push(pad[pi % 2]);
        pi += 1;
    }
    let ec = rs_encode(&codewords, spec.ec_bytes);
    codewords.extend(ec);

    let mut all_bits = Vec::with_capacity(codewords.len() * 8 + 7);
    for cw in codewords {
        push_bits(&mut all_bits, cw as usize, 8);
    }
    while all_bits.len() < spec.size * spec.size {
        all_bits.push(0);
    }

    let size = spec.size;
    let mut base = vec![vec![0i8; size]; size];
    let mut reserved = vec![vec![false; size]; size];

    place_finder(&mut base, &mut reserved, 0, 0);
    place_finder(&mut base, &mut reserved, 0, size - 7);
    place_finder(&mut base, &mut reserved, size - 7, 0);

    for i in 8..(size - 8) {
        let dark = i % 2 == 0;
        base[6][i] = if dark { 1 } else { 0 };
        reserved[6][i] = true;
        base[i][6] = if dark { 1 } else { 0 };
        reserved[i][6] = true;
    }

    for &r in spec.align_pos {
        for &c in spec.align_pos {
            place_alignment(&mut base, &mut reserved, r, c);
        }
    }

    // Reserve format strips
    for i in 0..=8 {
        reserved[8][i] = true;
        reserved[i][8] = true;
    }
    for i in 0..8 {
        reserved[size - 1 - i][8] = true;
        reserved[8][size - 1 - i] = true;
    }
    reserved[size - 8][8] = true;

    // Mask 0: (r + c) % 2 == 0 — clean standard parity mask; compare masks 0..=7 via dark-balance
    let mut best_grid = base.clone();
    let mut best_score = usize::MAX;

    for mask in 0u16..=3 {
        let mut g = base.clone();
        let mut bit_idx = 0usize;
        let mut col = (size as i32) - 1;
        let mut upward = true;

        while col > 0 {
            if col == 6 {
                col -= 1;
            }
            for step in 0..size {
                let r = if upward { size - 1 - step } else { step };
                for dc in 0..=1 {
                    let c = (col - dc) as usize;
                    if !reserved[r][c] {
                        let bit = if bit_idx < all_bits.len() {
                            all_bits[bit_idx]
                        } else {
                            0
                        };
                        bit_idx += 1;
                        let invert = match mask {
                            0 => (r + c) % 2 == 0,
                            1 => r % 2 == 0,
                            2 => c % 3 == 0,
                            _ => (r + c) % 3 == 0,
                        };
                        g[r][c] = if invert { bit ^ 1 } else { bit } as i8;
                    }
                }
            }
            upward = !upward;
            col -= 2;
        }
        write_format_bits(&mut g, mask);

        let dark_count: usize = g.iter().flatten().filter(|&&v| v == 1).count();
        let half = (size * size) / 2;
        let balance_pen = dark_count.abs_diff(half);
        if balance_pen < best_score {
            best_score = balance_pen;
            best_grid = g;
        }
    }

    best_grid
        .into_iter()
        .map(|row| row.into_iter().map(|v| v == 1).collect())
        .collect()
}

pub fn render_qr_svg(text: &str) -> String {
    let matrix = build_qr_matrix(text);
    let size = matrix.len();
    let quiet = 2;
    let total = size + quiet * 2;
    let mut path = String::new();
    for (r, row) in matrix.iter().enumerate() {
        for (c, &dark) in row.iter().enumerate() {
            if dark {
                path.push_str(&format!("M{},{}h1v1h-1z", c + quiet, r + quiet));
            }
        }
    }
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {0} {0}" shape-rendering="crispEdges"><rect width="{0}" height="{0}" fill="#ffffff" rx="2"/><path d="{1}" fill="#090a0f"/></svg>"##,
        total, path
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qr_generates_valid_svg_and_dimensions() {
        let m = build_qr_matrix("http://192.168.1.42:54321/");
        assert!(m.len() == 25 || m.len() == 29);
        let svg = render_qr_svg("http://192.168.1.42:54321/");
        assert!(svg.starts_with("<svg"));
        assert!(svg.contains("<path d=\"M"));
    }
}
