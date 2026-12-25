/**
 * Konfigurasi build CSS Tailwind.
 *
 * Palet warna: Honeydew #EAF7EC, Dust Grey #E2D9D9, Soft Blossom #DEAFC2,
 * Petal Pink #D480BB, Bright Lavender #A775C9.
 *
 * Warna bawaan Tailwind yang dipakai situs (purple, pink, rose, orange, amber,
 * emerald, teal, indigo, fuchsia, slate) ditimpa memakai keluarga warna palet
 * di atas. Jadi semua tombol, badge, dan teks ikut berubah tanpa mengubah
 * ratusan kelas di HTML. Langkah 50–200 dipakai untuk latar, 500 untuk warna
 * utama, dan 600–900 untuk teks supaya kontrasnya tetap cukup.
 */
module.exports = {
    content: ['./index.html', './js/**/*.js'],
    theme: {
        extend: {
            fontFamily: {
                sans: ['"Plus Jakarta Sans"', 'sans-serif'],
                display: ['"Nunito"', 'sans-serif']
            },
            colors: {
                // Palet utama
                honeydew: '#EAF7EC',
                dust: '#E2D9D9',
                blossom: '#DEAFC2',
                petal: '#D480BB',
                // Dipakai juga sebagai warna teks kecil, jadi digelapkan dari
                // #A775C9 agar lolos kontras 4,5:1 di atas latar putih.
                lavender: '#8E5CB1',

                // Ungu utama (Bright Lavender)
                lilac: {
                    50: '#F7F2FB',
                    100: '#EFE4F7',
                    200: '#E0CDED',
                    300: '#CDADE0',
                    400: '#BB90D6',
                    500: '#A775C9',
                    600: '#8E5CB1',
                    700: '#744995',
                    800: '#5A3873',
                    900: '#412751'
                },

                // Aksen kedua (Soft Blossom)
                tosca: {
                    50: '#FBF5F7',
                    100: '#F7EBEF',
                    200: '#F0DBE3',
                    300: '#E7C5D3',
                    400: '#DEAFC2',
                    500: '#CE92AA',
                    600: '#B3738D',
                    700: '#8E5770',
                    800: '#6A4254',
                    900: '#4C2F3D'
                },

                purple: {
                    50: '#F7F2FB',
                    100: '#EFE4F7',
                    200: '#E0CDED',
                    300: '#CDADE0',
                    400: '#BB90D6',
                    500: '#A775C9',
                    600: '#8E5CB1',
                    700: '#744995',
                    800: '#5A3873',
                    900: '#412751',
                    950: '#2C1A36'
                },

                violet: {
                    50: '#F7F2FB',
                    100: '#EFE4F7',
                    200: '#E0CDED',
                    300: '#CDADE0',
                    400: '#BB90D6',
                    500: '#A775C9',
                    600: '#8E5CB1',
                    700: '#744995',
                    800: '#5A3873',
                    900: '#412751'
                },

                fuchsia: {
                    50: '#FCF3F8',
                    100: '#F9E5F1',
                    200: '#F3CDE5',
                    300: '#E9B0D5',
                    400: '#DF98C8',
                    500: '#D480BB',
                    600: '#BA62A2',
                    700: '#9A4C85',
                    800: '#7A3C6A',
                    900: '#5A2C4E'
                },

                pink: {
                    50: '#FCF3F8',
                    100: '#F9E5F1',
                    200: '#F3CDE5',
                    300: '#E9B0D5',
                    400: '#DF98C8',
                    500: '#D480BB',
                    600: '#BA62A2',
                    700: '#9A4C85',
                    800: '#7A3C6A',
                    900: '#5A2C4E',
                    950: '#3A1C32'
                },

                rose: {
                    50: '#FCF5F7',
                    100: '#F9E9EE',
                    200: '#F2D7E0',
                    300: '#E8C0CE',
                    400: '#DEAFC2',
                    500: '#9E5670',
                    600: '#87445C',
                    700: '#8B546B',
                    800: '#6B4052',
                    900: '#4C2D3B'
                },

                orange: {
                    50: '#FDF7F8',
                    100: '#FAEDF0',
                    200: '#F4DEE4',
                    300: '#ECCBD4',
                    400: '#DEAFC2',
                    500: '#CE92AA',
                    600: '#B0738D',
                    700: '#8F5A70',
                    800: '#6E4555',
                    900: '#4D2F3C'
                },

                amber: {
                    50: '#FDF6FA',
                    100: '#FAEBF4',
                    200: '#F5D9EA',
                    300: '#ECC2DC',
                    400: '#DFA8CC',
                    500: '#D480BB',
                    600: '#BA62A2',
                    700: '#9A4C85',
                    800: '#7A3C6A',
                    900: '#5A2C4E'
                },

                emerald: {
                    50: '#F4FBF6',
                    100: '#EAF7EC',
                    200: '#D7EFDC',
                    300: '#BCE2C5',
                    400: '#9BD2A9',
                    500: '#7ABE8C',
                    600: '#5CA271',
                    700: '#356345',
                    800: '#356345',
                    900: '#24452F'
                },

                teal: {
                    50: '#F4FBF6',
                    100: '#EAF7EC',
                    200: '#D7EFDC',
                    300: '#BCE2C5',
                    400: '#9BD2A9',
                    500: '#7ABE8C',
                    600: '#5CA271',
                    700: '#356345',
                    800: '#356345',
                    900: '#24452F'
                },

                indigo: {
                    50: '#F7F2FB',
                    100: '#EFE4F7',
                    200: '#E0CDED',
                    300: '#CDADE0',
                    400: '#BB90D6',
                    500: '#A775C9',
                    600: '#8E5CB1',
                    700: '#744995',
                    800: '#5A3873',
                    900: '#412751'
                },

                // 400 dan 700 digelapkan dari palet bawaan Tailwind supaya teks
                // kecil di atas latar putih dan latar mint lolos kontras 4,5:1.
                slate: {
                    50: '#F8FAFC',
                    100: '#F1F5F9',
                    200: '#E2E8F0',
                    300: '#CBD5E1',
                    400: '#6B7280',
                    500: '#64748B',
                    600: '#475569',
                    700: '#334155',
                    800: '#1E293B',
                    900: '#0F172A',
                    950: '#020617'
                }
            }
        }
    }
};
