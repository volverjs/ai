import type { TranslationPair } from '../types/translation.js'

export const detectionSample = (text: string) => text.trimStart().slice(0, 1000)

export const defaultModel = 'Xenova/nllb-200-distilled-600M'

const nllbCodes = `ace_Arab ace_Latn afr_Latn aka_Latn amh_Ethi hye_Armn asm_Beng ast_Latn awa_Deva quy_Latn
ban_Latn bam_Latn bjn_Arab bjn_Latn bak_Cyrl eus_Latn bel_Cyrl bem_Latn ben_Beng bho_Deva bos_Latn bug_Latn
bul_Cyrl mya_Mymr cat_Latn ceb_Latn tzm_Tfng ayr_Latn knc_Arab knc_Latn ckb_Arab hne_Deva zho_Hans zho_Hant
cjk_Latn crh_Latn hrv_Latn ces_Latn dan_Latn prs_Arab nld_Latn dyu_Latn dzo_Tibt pan_Guru ydd_Hebr arz_Arab
eng_Latn epo_Latn est_Latn ewe_Latn fao_Latn fij_Latn fin_Latn fon_Latn fra_Latn fur_Latn glg_Latn lug_Latn
kat_Geor deu_Latn ell_Grek grn_Latn guj_Gujr hat_Latn khk_Cyrl hau_Latn heb_Hebr hin_Deva hun_Latn isl_Latn
ibo_Latn ilo_Latn ind_Latn gle_Latn ita_Latn jpn_Jpan jav_Latn kac_Latn kbp_Latn kea_Latn kab_Latn kam_Latn
kan_Knda kas_Arab kas_Deva kaz_Cyrl khm_Khmr kon_Latn kik_Latn kmb_Latn kin_Latn kor_Hang kir_Cyrl lao_Laoo
ltg_Latn lij_Latn lim_Latn lin_Latn lit_Latn lmo_Latn lua_Latn luo_Latn ltz_Latn mkd_Cyrl mag_Deva mai_Deva
mal_Mlym mlt_Latn mri_Latn mar_Deva mni_Beng acm_Arab min_Latn lus_Latn arb_Arab ary_Arab
mos_Latn ars_Arab npi_Deva fuv_Latn azj_Latn apc_Arab kmr_Latn nso_Latn uzn_Latn nob_Latn nno_Latn nus_Latn
nya_Latn oci_Latn ory_Orya pag_Latn pap_Latn plt_Latn pol_Latn por_Latn ron_Latn run_Latn rus_Cyrl smo_Latn
sag_Latn san_Deva sat_Beng srd_Latn gla_Latn srp_Cyrl shn_Mymr sna_Latn scn_Latn szl_Latn snd_Arab sin_Sinh
slk_Latn slv_Latn som_Latn azb_Arab ajp_Arab pbt_Arab sot_Latn dik_Latn spa_Latn lvs_Latn zsm_Latn bod_Tibt
sun_Latn swh_Latn ssw_Latn swe_Latn tgl_Latn tgk_Cyrl taq_Latn taq_Tfng tam_Taml tat_Cyrl acq_Arab tel_Telu
tha_Thai tir_Ethi tpi_Latn als_Latn tso_Latn tsn_Latn tum_Latn aeb_Arab tur_Latn tuk_Latn twi_Latn ukr_Cyrl
umb_Latn urd_Arab uig_Arab vec_Latn vie_Latn war_Latn cym_Latn gaz_Latn pes_Arab wol_Latn xho_Latn yor_Latn
yue_Hant zul_Latn`.split(/\s+/)

const codes = new Map<string, string>()
const parseLanguage = (tag: string) => {
    const locale = new Intl.Locale(tag)
    if (!locale.language || locale.language === 'und') {
        throw new RangeError('Choose a specific language')
    }
    return locale
}

const nativeCode = (code: string) => {
    if (!nllbCodes.includes(code)) {
        return parseLanguage(code).baseName
    }
    const locale = new Intl.Locale(code.replace('_', '-'))
    if (code === 'kor_Hang') {
        return 'ko'
    }
    return locale.script === new Intl.Locale(locale.language).maximize().script && locale.language !== 'zh'
        ? new Intl.Locale(locale.language, { region: locale.region }).baseName
        : locale.baseName
}

export const nativePair = ({ from, to }: TranslationPair): TranslationPair => {
    const pair = { from: nativeCode(from), to: nativeCode(to) }
    if (pair.from === pair.to) {
        throw new RangeError('Choose two different languages')
    }
    return pair
}

const nllbCode = (tag: string) => {
    if (nllbCodes.includes(tag)) {
        return tag
    }
    if (!codes.size) {
        for (const id of nllbCodes) {
            const locale = new Intl.Locale(id.replace('_', '-'))
            // Canonical aliases such as twi -> ak must not replace the primary token.
            if (!codes.has(locale.baseName)) {
                codes.set(locale.baseName, id)
            }
        }
        codes.set('ko-Kore', 'kor_Hang')
        codes.set('no-Latn', 'nob_Latn')
        codes.set('ps-Arab', 'pbt_Arab')
    }
    const locale = parseLanguage(tag).maximize()
    const code = codes.get(locale.baseName) ?? codes.get(`${locale.language}-${locale.script}`)
    if (!code) {
        throw new RangeError(`Unsupported NLLB language: ${tag}`)
    }
    return code
}

export const modelPair = (pair: TranslationPair, model = defaultModel): TranslationPair => {
    if (model === defaultModel) {
        const from = nllbCode(pair.from)
        const to = nllbCode(pair.to)
        if (from === to) {
            throw new RangeError('This model maps the source and target to the same language')
        }
        return { from, to }
    }
    const opus = /^Xenova\/opus-mt-([a-z]{2})-([a-z]{2})$/.exec(model)
    if (opus) {
        const from = new Intl.Locale(nativeCode(pair.from)).language
        const to = new Intl.Locale(nativeCode(pair.to)).language
        if (from !== opus[1] || to !== opus[2]) {
            throw new RangeError(`Language pair does not match ${model}`)
        }
        return { from, to }
    }
    return pair
}
