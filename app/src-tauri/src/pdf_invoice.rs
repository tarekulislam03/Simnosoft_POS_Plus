use crate::pos::{SaleDetail, ShopSettings};
use std::collections::BTreeMap;
use std::fmt::Write as _;

const PAGE_W: f32 = 595.28;
const PAGE_H: f32 = 841.89;
const MARGIN: f32 = 28.0;
const CONTENT_W: f32 = PAGE_W - 2.0 * MARGIN; // 539.28

fn pdf_escape(text: &str) -> String {
    let normalized = text.replace('₹', "Rs.");
    let mut out = String::with_capacity(normalized.len());
    for ch in normalized.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            c if c.is_ascii() && !c.is_ascii_control() => out.push(c),
            _ => out.push(' '),
        }
    }
    out
}

fn format_money(paise: i64) -> String {
    let neg = paise < 0;
    let abs = paise.abs();
    let rupees = abs / 100;
    let dec = abs % 100;
    let r_str = format_indian_int(rupees);
    if neg {
        format!("-{r_str}.{dec:02}")
    } else {
        format!("{r_str}.{dec:02}")
    }
}

fn format_indian_int(n: i64) -> String {
    let s = n.to_string();
    if s.len() <= 3 {
        return s;
    }
    let last3 = &s[s.len() - 3..];
    let rest = &s[..s.len() - 3];
    let mut parts = Vec::new();
    let mut i = rest.len();
    while i > 2 {
        parts.push(&rest[i - 2..i]);
        i -= 2;
    }
    if i > 0 {
        parts.push(&rest[..i]);
    }
    parts.reverse();
    format!("{},{last3}", parts.join(","))
}

fn two_digits(n: u64) -> String {
    const ONES: [&str; 20] = [
        "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
        "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
        "Eighteen", "Nineteen",
    ];
    const TENS: [&str; 10] = [
        "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
    ];
    if n < 20 {
        ONES[n as usize].to_string()
    } else {
        let t = TENS[(n / 10) as usize];
        let o = ONES[(n % 10) as usize];
        if o.is_empty() {
            t.to_string()
        } else {
            format!("{t} {o}")
        }
    }
}

fn three_digits(n: u64) -> String {
    let h = n / 100;
    let rem = n % 100;
    let ones = two_digits(h);
    if h > 0 && rem > 0 {
        format!("{ones} Hundred {}", two_digits(rem))
    } else if h > 0 {
        format!("{ones} Hundred")
    } else {
        two_digits(rem)
    }
}

fn int_to_indian_words(n: u64) -> String {
    if n == 0 {
        return "Zero".to_string();
    }
    let crore = n / 10_000_000;
    let lakh = (n % 10_000_000) / 100_000;
    let thousand = (n % 100_000) / 1_000;
    let rest = n % 1_000;
    let mut parts = Vec::new();
    if crore > 0 {
        parts.push(format!("{} Crore", int_to_indian_words(crore)));
    }
    if lakh > 0 {
        parts.push(format!("{} Lakh", two_digits(lakh)));
    }
    if thousand > 0 {
        parts.push(format!("{} Thousand", two_digits(thousand)));
    }
    if rest > 0 {
        parts.push(three_digits(rest));
    }
    parts.join(" ")
}

fn paise_to_words(paise: i64) -> String {
    let abs = paise.unsigned_abs();
    let rupees = abs / 100;
    let rem = abs % 100;
    if rem > 0 {
        format!(
            "Indian Rupee {} and {} Paise Only",
            int_to_indian_words(rupees),
            two_digits(rem)
        )
    } else {
        format!("Indian Rupee {} Only", int_to_indian_words(rupees))
    }
}

fn state_label(code: &str) -> String {
    let c = code.trim();
    let name = match c {
        "07" => Some("Delhi"),
        "09" => Some("Uttar Pradesh"),
        "19" => Some("West Bengal"),
        "24" => Some("Gujarat"),
        "27" => Some("Maharashtra"),
        "29" => Some("Karnataka"),
        "32" => Some("Kerala"),
        "33" => Some("Tamil Nadu"),
        "36" => Some("Telangana"),
        "37" => Some("Andhra Pradesh"),
        _ => None,
    };
    match name {
        Some(n) => format!("{n}, Code : {c}"),
        None if !c.is_empty() => format!("Code : {c}"),
        None => "-".to_string(),
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('.');
        out
    }
}

struct PdfBuilder {
    pages: Vec<String>,
    current: String,
    y: f32,
}

impl PdfBuilder {
    fn new() -> Self {
        Self {
            pages: Vec::new(),
            current: String::new(),
            y: PAGE_H - MARGIN,
        }
    }

    fn finish_page(&mut self) {
        let page = std::mem::take(&mut self.current);
        self.pages.push(page);
        self.y = PAGE_H - MARGIN;
    }

    fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32) {
        let _ = writeln!(self.current, "0.6 w {x1:.2} {y1:.2} m {x2:.2} {y2:.2} l S");
    }

    fn rect(&mut self, x: f32, y_top: f32, w: f32, h: f32) {
        let y_bot = y_top - h;
        let _ = writeln!(self.current, "0.7 w {x:.2} {y_bot:.2} {w:.2} {h:.2} re S");
    }

    fn text(&mut self, font: &str, size: f32, x: f32, y: f32, text: &str) {
        let esc = pdf_escape(text);
        let _ = writeln!(
            self.current,
            "BT /{font} {size:.1} Tf {x:.2} {y:.2} Td ({esc}) Tj ET"
        );
    }

    fn text_right(&mut self, font: &str, size: f32, x_right: f32, y: f32, text: &str) {
        // Approximate Helvetica glyph width (~0.52 * size per char, 0.55 for bold)
        let factor = if font == "F2" || font == "F4" {
            0.55
        } else {
            0.51
        };
        let approx_w = (text.chars().count() as f32) * size * factor;
        self.text(font, size, x_right - approx_w, y, text);
    }

    fn text_center(&mut self, font: &str, size: f32, x_center: f32, y: f32, text: &str) {
        let factor = if font == "F2" || font == "F4" {
            0.55
        } else {
            0.51
        };
        let approx_w = (text.chars().count() as f32) * size * factor;
        self.text(font, size, x_center - approx_w / 2.0, y, text);
    }

    fn build_pdf(mut self) -> Vec<u8> {
        if !self.current.is_empty() {
            self.finish_page();
        }
        let page_count = self.pages.len();
        // Object layout:
        // 1: Catalog, 2: Pages, 3..=6: Fonts (F1..F4)
        // Then per page: Page obj + Content stream obj
        let mut objects: Vec<String> = Vec::new();
        objects.push("<< /Type /Catalog /Pages 2 0 R >>".to_string());

        let mut kids = String::new();
        for i in 0..page_count {
            let page_obj_id = 7 + i * 2;
            let _ = write!(kids, "{page_obj_id} 0 R ");
        }
        objects.push(format!(
            "<< /Type /Pages /Kids [ {kids}] /Count {page_count} >>"
        ));
        objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string());
        objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>".to_string());
        objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>".to_string());
        objects.push(
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique >>".to_string(),
        );

        for (i, stream) in self.pages.into_iter().enumerate() {
            let content_obj_id = 7 + i * 2 + 1;
            let page_obj = format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {PAGE_W:.2} {PAGE_H:.2}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents {content_obj_id} 0 R >>"
            );
            let content_obj = format!(
                "<< /Length {} >>\nstream\n{stream}endstream",
                stream.len()
            );
            objects.push(page_obj);
            objects.push(content_obj);
        }

        let mut pdf = Vec::new();
        pdf.extend_from_slice(b"%PDF-1.4\n");
        let mut offsets = Vec::with_capacity(objects.len());
        for (idx, body) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            let obj_num = idx + 1;
            pdf.extend_from_slice(format!("{obj_num} 0 obj\n{body}\nendobj\n").as_bytes());
        }

        let xref_offset = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n", objects.len() + 1).as_bytes());
        pdf.extend_from_slice(b"0000000000 65535 f \n");
        for off in offsets {
            pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
                objects.len() + 1
            )
            .as_bytes(),
        );
        pdf
    }
}

pub fn generate_tally_invoice_pdf(sale: &SaleDetail, settings: &ShopSettings) -> Vec<u8> {
    let mut p = PdfBuilder::new();
    let x0 = MARGIN;
    let x_right = PAGE_W - MARGIN;
    let x_mid = x0 + CONTENT_W * 0.5;
    let x_meta_mid = x_mid + (CONTENT_W * 0.5) * 0.5;

    let shop_state = if !settings.state_code.trim().is_empty() {
        settings.state_code.trim().to_string()
    } else if settings.gstin.len() >= 2 {
        settings.gstin[..2].to_string()
    } else {
        "19".to_string()
    };

    let buyer_state = if !sale.customer_state_code.trim().is_empty() {
        sale.customer_state_code.trim().to_string()
    } else if sale.customer_gstin.len() >= 2 {
        sale.customer_gstin[..2].to_string()
    } else {
        shop_state.clone()
    };

    let is_interstate = sale.igst_paise > 0;
    let total_tax = sale.cgst_paise + sale.sgst_paise + sale.igst_paise;
    let total_qty: f64 = sale.items.iter().map(|i| i.qty).sum();
    let total_taxable: i64 = sale.items.iter().map(|i| i.taxable_paise).sum();

    // Title
    let title = if sale.status == "cancelled" {
        "Tax Invoice (CANCELLED)"
    } else {
        "Tax Invoice"
    };
    p.text_center("F2", 13.0, PAGE_W / 2.0, p.y - 12.0, title);
    p.y -= 20.0;

    // Top Header Box (Seller/Buyer + Invoice Metadata)
    let top_y = p.y;
    let block_h = 66.0;
    let top_h = block_h * 2.0;
    p.rect(x0, top_y, CONTENT_W, top_h);
    p.line(x_mid, top_y, x_mid, top_y - top_h);

    // Left 2 blocks (Seller + Buyer, 66pt each)
    p.line(x0, top_y - block_h, x_mid, top_y - block_h);

    // Seller
    p.text("F2", 9.5, x0 + 5.0, top_y - 12.0, &truncate_chars(&settings.shop_name, 42));
    p.text("F1", 8.5, x0 + 5.0, top_y - 23.0, &truncate_chars(&settings.address, 48));
    p.text("F1", 8.5, x0 + 5.0, top_y - 34.0, &format!("Ph: {}", settings.phone));
    let gstin_disp = if settings.gstin.is_empty() { "Unregistered" } else { &settings.gstin };
    p.text("F1", 8.5, x0 + 5.0, top_y - 45.0, &format!("GSTIN/UIN : {gstin_disp}"));
    p.text("F1", 8.5, x0 + 5.0, top_y - 56.0, &format!("State Name : {}", state_label(&shop_state)));

    let cust_name = if sale.customer_name.trim().is_empty() {
        "Walk-in Customer"
    } else {
        sale.customer_name.trim()
    };

    // Buyer
    let by = top_y - block_h;
    p.text("F1", 8.0, x0 + 5.0, by - 11.0, "Buyer (Bill to)");
    p.text("F2", 9.0, x0 + 5.0, by - 22.0, &truncate_chars(cust_name, 42));
    if !sale.customer_phone.is_empty() {
        p.text("F1", 8.5, x0 + 5.0, by - 33.0, &format!("Ph: {}", sale.customer_phone));
    }
    if !sale.customer_gstin.is_empty() {
        p.text("F1", 8.5, x0 + 5.0, by - 44.0, &format!("GSTIN/UIN : {}", sale.customer_gstin));
    }
    p.text("F1", 8.5, x0 + 5.0, by - 55.0, &format!("State Name : {}", state_label(&buyer_state)));

    // Right metadata grid (2 rows of 66pt)
    let row_h = block_h;
    p.line(x_meta_mid, top_y, x_meta_mid, top_y - top_h);
    p.line(x_mid, top_y - row_h, x_right, top_y - row_h);

    let date_short = sale.created_at.split(' ').next().unwrap_or(&sale.created_at);
    let meta_cells = [
        ("Invoice No.", sale.bill_no.as_str(), "Dated", date_short),
        ("Delivery Note", "", "Mode/Terms of Payment", &sale.payment_mode.to_uppercase()),
    ];
    for (idx, (l1, v1, l2, v2)) in meta_cells.iter().enumerate() {
        let ry = top_y - (idx as f32) * row_h;
        p.text("F1", 7.5, x_mid + 4.0, ry - 11.0, l1);
        if !v1.is_empty() {
            p.text("F2", 8.5, x_mid + 4.0, ry - 24.0, v1);
        }
        p.text("F1", 7.5, x_meta_mid + 4.0, ry - 11.0, l2);
        if !v2.is_empty() {
            p.text("F2", 8.5, x_meta_mid + 4.0, ry - 24.0, v2);
        }
    }

    p.y = top_y - top_h;

    // Items Table Columns
    let cols = [24.0, 219.28, 56.0, 56.0, 56.0, 28.0, 34.0, 66.0];
    let mut cx = Vec::with_capacity(cols.len() + 1);
    let mut acc = x0;
    cx.push(acc);
    for w in cols {
        acc += w;
        cx.push(acc);
    }

    let draw_items_header = |pdf: &mut PdfBuilder, y_start: f32| -> f32 {
        let hh = 24.0;
        pdf.rect(x0, y_start, CONTENT_W, hh);
        for &x in &cx[1..cx.len() - 1] {
            pdf.line(x, y_start, x, y_start - hh);
        }
        pdf.text_center("F1", 8.0, (cx[0] + cx[1]) / 2.0, y_start - 10.0, "Sl");
        pdf.text_center("F1", 8.0, (cx[0] + cx[1]) / 2.0, y_start - 19.0, "No.");
        pdf.text_center("F1", 8.0, (cx[1] + cx[2]) / 2.0, y_start - 14.0, "Description of Goods");
        pdf.text_center("F1", 8.0, (cx[2] + cx[3]) / 2.0, y_start - 14.0, "HSN/SAC");
        pdf.text_center("F1", 8.0, (cx[3] + cx[4]) / 2.0, y_start - 14.0, "Quantity");
        pdf.text_center("F1", 8.0, (cx[4] + cx[5]) / 2.0, y_start - 14.0, "Rate");
        pdf.text_center("F1", 8.0, (cx[5] + cx[6]) / 2.0, y_start - 14.0, "per");
        pdf.text_center("F1", 8.0, (cx[6] + cx[7]) / 2.0, y_start - 14.0, "Disc.%");
        pdf.text_center("F1", 8.0, (cx[7] + cx[8]) / 2.0, y_start - 14.0, "Amount");
        y_start - hh
    };

    let cur_y = p.y;
    p.y = draw_items_header(&mut p, cur_y);
    let mut table_body_top = p.y;

    let draw_col_lines = |pdf: &mut PdfBuilder, y_top: f32, y_bot: f32| {
        pdf.line(x0, y_top, x0, y_bot);
        pdf.line(x_right, y_top, x_right, y_bot);
        for &x in &cx[1..cx.len() - 1] {
            pdf.line(x, y_top, x, y_bot);
        }
    };

    for (idx, item) in sale.items.iter().enumerate() {
        if p.y < MARGIN + 180.0 {
            let cur_y = p.y;
            draw_col_lines(&mut p, table_body_top, cur_y);
            p.line(x0, cur_y, x_right, cur_y);
            p.finish_page();
            let top_next = p.y;
            p.y = draw_items_header(&mut p, top_next);
            table_body_top = p.y;
        }
        let row_y = p.y - 12.0;
        p.text_center("F1", 8.5, (cx[0] + cx[1]) / 2.0, row_y, &(idx + 1).to_string());
        let desc = format!(
            "{} {}{}{}",
            item.brand,
            item.product_name,
            if item.shade_code.is_empty() {
                String::new()
            } else {
                format!(" [{}]", item.shade_code)
            },
            if item.pack_size.is_empty() {
                String::new()
            } else {
                format!(" ({})", item.pack_size)
            }
        );
        p.text("F2", 8.5, cx[1] + 4.0, row_y, &truncate_chars(&desc, 42));
        p.text_center("F1", 8.5, (cx[2] + cx[3]) / 2.0, row_y, &item.hsn_code);
        p.text_right("F2", 8.5, cx[4] - 4.0, row_y, &format!("{} Nos", item.qty));
        let unit_excl = if item.qty > 0.0 {
            (item.taxable_paise as f64 / item.qty).round() as i64
        } else {
            item.rate_paise
        };
        p.text_right("F1", 8.5, cx[5] - 4.0, row_y, &format_money(unit_excl));
        p.text_center("F1", 8.5, (cx[5] + cx[6]) / 2.0, row_y, "Nos");
        p.text_right("F2", 8.5, cx[8] - 4.0, row_y, &format_money(item.taxable_paise));
        p.y -= 16.0;
    }

    // Tax & Round Off ledger lines
    p.y -= 4.0;
    if is_interstate {
        p.text_right("F4", 8.5, cx[2] - 6.0, p.y - 10.0, "IGST");
        p.text_right("F2", 8.5, cx[8] - 4.0, p.y - 10.0, &format_money(sale.igst_paise));
        p.y -= 14.0;
    } else {
        p.text_right("F4", 8.5, cx[2] - 6.0, p.y - 10.0, "CGST");
        p.text_right("F2", 8.5, cx[8] - 4.0, p.y - 10.0, &format_money(sale.cgst_paise));
        p.y -= 13.0;
        p.text_right("F4", 8.5, cx[2] - 6.0, p.y - 10.0, "SGST");
        p.text_right("F2", 8.5, cx[8] - 4.0, p.y - 10.0, &format_money(sale.sgst_paise));
        p.y -= 14.0;
    }
    if sale.round_off_paise != 0 {
        p.text_right("F3", 8.5, cx[2] - 6.0, p.y - 10.0, "Round Off");
        p.text_right("F1", 8.5, cx[8] - 4.0, p.y - 10.0, &format_money(sale.round_off_paise));
        p.y -= 14.0;
    }

    let body_end_y = p.y;
    draw_col_lines(&mut p, table_body_top, body_end_y);

    // Total Row
    let tot_h = 18.0;
    let tot_y = p.y;
    p.rect(x0, tot_y, CONTENT_W, tot_h);
    draw_col_lines(&mut p, tot_y, tot_y - tot_h);
    p.text_right("F1", 8.5, cx[2] - 6.0, p.y - 12.0, "Total");
    p.text_right("F2", 8.5, cx[4] - 4.0, p.y - 12.0, &format!("{total_qty} Nos"));
    p.text_right("F2", 9.5, cx[8] - 4.0, p.y - 12.0, &format!("Rs. {}", format_money(sale.total_paise)));
    p.y -= tot_h;

    // Amount Chargeable in Words
    let words_h = 28.0;
    p.rect(x0, p.y, CONTENT_W, words_h);
    p.text("F1", 8.0, x0 + 5.0, p.y - 10.0, "Amount Chargeable (in words)");
    p.text_right("F3", 8.0, x_right - 5.0, p.y - 10.0, "E. & O.E");
    p.text("F2", 8.5, x0 + 5.0, p.y - 22.0, &paise_to_words(sale.total_paise));
    p.y -= words_h;

    // HSN Summary Table
    let mut hsn_map: BTreeMap<String, (f64, i64, i64, i64, i64)> = BTreeMap::new();
    for item in &sale.items {
        let key = format!("{}|{}", item.hsn_code, item.gst_percent);
        let entry = hsn_map.entry(key).or_insert((item.gst_percent, 0, 0, 0, 0));
        entry.1 += item.taxable_paise;
        entry.2 += item.cgst_paise;
        entry.3 += item.sgst_paise;
        entry.4 += item.igst_paise;
    }

    let hsn_hdr_h = 24.0;
    let hsn_row_h = 15.0;
    let total_hsn_h = hsn_hdr_h + (hsn_map.len() as f32 + 1.0) * hsn_row_h + 95.0;
    if p.y < MARGIN + total_hsn_h {
        p.finish_page();
    }

    p.rect(x0, p.y, CONTENT_W, hsn_hdr_h);
    let hsn_x = if is_interstate {
        vec![x0, x0 + 110.0, x0 + 230.0, x0 + 310.0, x0 + 420.0, x_right]
    } else {
        vec![x0, x0 + 95.0, x0 + 185.0, x0 + 235.0, x0 + 315.0, x0 + 365.0, x0 + 445.0, x_right]
    };
    p.line(hsn_x[1], p.y, hsn_x[1], p.y - hsn_hdr_h);
    p.line(hsn_x[2], p.y, hsn_x[2], p.y - hsn_hdr_h);
    p.line(*hsn_x.last().unwrap() - (x_right - hsn_x[hsn_x.len() - 2]), p.y, hsn_x[hsn_x.len() - 2], p.y - hsn_hdr_h);
    p.line(hsn_x[2], p.y - 12.0, hsn_x[hsn_x.len() - 2], p.y - 12.0);
    p.text("F1", 8.0, x0 + 5.0, p.y - 14.0, "HSN/SAC");
    p.text_right("F1", 8.0, hsn_x[2] - 4.0, p.y - 14.0, "Taxable Value");
    if is_interstate {
        p.line(hsn_x[3], p.y - 12.0, hsn_x[3], p.y - hsn_hdr_h);
        p.text_center("F1", 8.0, (hsn_x[2] + hsn_x[4]) / 2.0, p.y - 9.0, "Integrated Tax");
        p.text_right("F1", 7.5, hsn_x[3] - 4.0, p.y - 21.0, "Rate");
        p.text_right("F1", 7.5, hsn_x[4] - 4.0, p.y - 21.0, "Amount");
        p.text_right("F1", 8.0, x_right - 4.0, p.y - 14.0, "Total Tax");
    } else {
        p.line(hsn_x[3], p.y - 12.0, hsn_x[3], p.y - hsn_hdr_h);
        p.line(hsn_x[4], p.y, hsn_x[4], p.y - hsn_hdr_h);
        p.line(hsn_x[5], p.y - 12.0, hsn_x[5], p.y - hsn_hdr_h);
        p.text_center("F1", 8.0, (hsn_x[2] + hsn_x[4]) / 2.0, p.y - 9.0, "Central Tax");
        p.text_center("F1", 8.0, (hsn_x[4] + hsn_x[6]) / 2.0, p.y - 9.0, "State Tax");
        p.text_right("F1", 7.5, hsn_x[3] - 4.0, p.y - 21.0, "Rate");
        p.text_right("F1", 7.5, hsn_x[4] - 4.0, p.y - 21.0, "Amount");
        p.text_right("F1", 7.5, hsn_x[5] - 4.0, p.y - 21.0, "Rate");
        p.text_right("F1", 7.5, hsn_x[6] - 4.0, p.y - 21.0, "Amount");
        p.text_right("F1", 8.0, x_right - 4.0, p.y - 14.0, "Total Tax");
    }
    p.y -= hsn_hdr_h;

    for (key, (gst_pct, tax_val, cgst, sgst, igst)) in &hsn_map {
        let hsn = key.split('|').next().unwrap_or("-");
        p.rect(x0, p.y, CONTENT_W, hsn_row_h);
        for &x in &hsn_x[1..hsn_x.len() - 1] {
            p.line(x, p.y, x, p.y - hsn_row_h);
        }
        let ry = p.y - 11.0;
        p.text("F1", 8.0, x0 + 5.0, ry, hsn);
        p.text_right("F1", 8.0, hsn_x[2] - 4.0, ry, &format_money(*tax_val));
        if is_interstate {
            p.text_right("F1", 8.0, hsn_x[3] - 4.0, ry, &format!("{gst_pct}%"));
            p.text_right("F1", 8.0, hsn_x[4] - 4.0, ry, &format_money(*igst));
            p.text_right("F1", 8.0, x_right - 4.0, ry, &format_money(*igst));
        } else {
            p.text_right("F1", 8.0, hsn_x[3] - 4.0, ry, &format!("{}%", gst_pct / 2.0));
            p.text_right("F1", 8.0, hsn_x[4] - 4.0, ry, &format_money(*cgst));
            p.text_right("F1", 8.0, hsn_x[5] - 4.0, ry, &format!("{}%", gst_pct / 2.0));
            p.text_right("F1", 8.0, hsn_x[6] - 4.0, ry, &format_money(*sgst));
            p.text_right("F1", 8.0, x_right - 4.0, ry, &format_money(*cgst + *sgst));
        }
        p.y -= hsn_row_h;
    }

    // HSN Total row
    p.rect(x0, p.y, CONTENT_W, hsn_row_h);
    for &x in &hsn_x[1..hsn_x.len() - 1] {
        p.line(x, p.y, x, p.y - hsn_row_h);
    }
    let ty = p.y - 11.0;
    p.text_right("F2", 8.0, hsn_x[1] - 4.0, ty, "Total");
    p.text_right("F2", 8.0, hsn_x[2] - 4.0, ty, &format_money(total_taxable));
    if is_interstate {
        p.text_right("F2", 8.0, hsn_x[4] - 4.0, ty, &format_money(sale.igst_paise));
    } else {
        p.text_right("F2", 8.0, hsn_x[4] - 4.0, ty, &format_money(sale.cgst_paise));
        p.text_right("F2", 8.0, hsn_x[6] - 4.0, ty, &format_money(sale.sgst_paise));
    }
    p.text_right("F2", 8.0, x_right - 4.0, ty, &format_money(total_tax));
    p.y -= hsn_row_h;

    // Tax Amount in Words + Declaration + Authorised Signatory
    let tw_h = 20.0;
    p.rect(x0, p.y, CONTENT_W, tw_h);
    p.text("F1", 8.0, x0 + 5.0, p.y - 13.0, &format!("Tax Amount (in words) : {}", paise_to_words(total_tax)));
    p.y -= tw_h;

    let sig_h = 56.0;
    p.rect(x0, p.y, CONTENT_W, sig_h);
    p.line(x_mid, p.y, x_mid, p.y - sig_h);
    p.text("F1", 8.0, x0 + 5.0, p.y - 11.0, "Declaration");
    p.text("F1", 7.5, x0 + 5.0, p.y - 23.0, "We declare that this invoice shows the actual price of the");
    p.text("F1", 7.5, x0 + 5.0, p.y - 33.0, "goods described and that all particulars are true and correct.");

    p.text_right("F2", 8.5, x_right - 6.0, p.y - 12.0, &format!("for {}", truncate_chars(&settings.shop_name, 34)));
    p.text_right("F1", 8.0, x_right - 6.0, p.y - 48.0, "Authorised Signatory");
    p.y -= sig_h;

    p.text_center("F1", 8.0, PAGE_W / 2.0, p.y - 12.0, "This is a Computer Generated Invoice");

    p.build_pdf()
}
