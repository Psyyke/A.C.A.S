// Position feature extraction, Polyglot Zobrist-64 hashing, 32-byte structural fingerprints, and distilled MLP evaluators.
// Loads weights from knowledge-pack/distilled-ml-weights.bin with zero runtime ONNX or LLM overhead.

import { Chess } from '../libraries/chessjs/chess.js';
import {
    PIECE_VALUES,
    otherColor,
    safeChess,
    listPieces,
    geometricAttackers,
    isIsolatedPawn,
    isPassedPawn,
    isOutpostSquare
} from './board-analysis.js';
import { pinAwareSee } from './binprop-chess.js';

const FILES = 'abcdefgh';

// Exact standard 781-entry Polyglot Zobrist-64 random table (matches rodent.bin, tal, anand, nimzowitsch, tricky).
export const POLYGLOT_RANDOM64 = Object.freeze([
    0x9D39247E33776D41n, 0x2AF7398005AAA5C7n, 0x44DB015024623547n, 0x9C15F73E62A76AE2n, 0x75834465489C0C89n, 0x3290AC3A203001BFn, 0x0FBBAD1F61042279n, 0xE83A908FF2FB60CAn,
    0x0D7E765D58755C10n, 0x1A083822CEAFE02Dn, 0x9605D5F0E25EC3B0n, 0xD021FF5CD13A2ED5n, 0x40BDF15D4A672E32n, 0x011355146FD56395n, 0x5DB4832046F3D9E5n, 0x239F8B2D7FF719CCn,
    0x05D1A1AE85B49AA1n, 0x679F848F6E8FC971n, 0x7449BBFF801FED0Bn, 0x7D11CDB1C3B7ADF0n, 0x82C7709E781EB7CCn, 0xF3218F1C9510786Cn, 0x331478F3AF51BBE6n, 0x4BB38DE5E7219443n,
    0xAA649C6EBCFD50FCn, 0x8DBD98A352AFD40Bn, 0x87D2074B81D79217n, 0x19F3C751D3E92AE1n, 0xB4AB30F062B19ABFn, 0x7B0500AC42047AC4n, 0xC9452CA81A09D85Dn, 0x24AA6C514DA27500n,
    0x4C9F34427501B447n, 0x14A68FD73C910841n, 0xA71B9B83461CBD93n, 0x03488B95B0F1850Fn, 0x637B2B34FF93C040n, 0x09D1BC9A3DD90A94n, 0x3575668334A1DD3Bn, 0x735E2B97A4C45A23n,
    0x18727070F1BD400Bn, 0x1FCBACD259BF02E7n, 0xD310A7C2CE9B6555n, 0xBF983FE0FE5D8244n, 0x9F74D14F7454A824n, 0x51EBDC4AB9BA3035n, 0x5C82C505DB9AB0FAn, 0xFCF7FE8A3430B241n,
    0x3253A729B9BA3DDEn, 0x8C74C368081B3075n, 0xB9BC6C87167C33E7n, 0x7EF48F2B83024E20n, 0x11D505D4C351BD7Fn, 0x6568FCA92C76A243n, 0x4DE0B0F40F32A7B8n, 0x96D693460CC37E5Dn,
    0x42E240CB63689F2Fn, 0x6D2BDCDAE2919661n, 0x42880B0236E4D951n, 0x5F0F4A5898171BB6n, 0x39F890F579F92F88n, 0x93C5B5F47356388Bn, 0x63DC359D8D231B78n, 0xEC16CA8AEA98AD76n,
    0x5355F900C2A82DC7n, 0x07FB9F855A997142n, 0x5093417AA8A7ED5En, 0x7BCBC38DA25A7F3Cn, 0x19FC8A768CF4B6D4n, 0x637A7780DECFC0D9n, 0x8249A47AEE0E41F7n, 0x79AD695501E7D1E8n,
    0x14ACBAF4777D5776n, 0xF145B6BECCDEA195n, 0xDABF2AC8201752FCn, 0x24C3C94DF9C8D3F6n, 0xBB6E2924F03912EAn, 0x0CE26C0B95C980D9n, 0xA49CD132BFBF7CC4n, 0xE99D662AF4243939n,
    0x27E6AD7891165C3Fn, 0x8535F040B9744FF1n, 0x54B3F4FA5F40D873n, 0x72B12C32127FED2Bn, 0xEE954D3C7B411F47n, 0x9A85AC909A24EAA1n, 0x70AC4CD9F04F21F5n, 0xF9B89D3E99A075C2n,
    0x87B3E2B2B5C907B1n, 0xA366E5B8C54F48B8n, 0xAE4A9346CC3F7CF2n, 0x1920C04D47267BBDn, 0x87BF02C6B49E2AE9n, 0x092237AC237F3859n, 0xFF07F64EF8ED14D0n, 0x8DE8DCA9F03CC54En,
    0x9C1633264DB49C89n, 0xB3F22C3D0B0B38EDn, 0x390E5FB44D01144Bn, 0x5BFEA5B4712768E9n, 0x1E1032911FA78984n, 0x9A74ACB964E78CB3n, 0x4F80F7A035DAFB04n, 0x6304D09A0B3738C4n,
    0x2171E64683023A08n, 0x5B9B63EB9CEFF80Cn, 0x506AACF489889342n, 0x1881AFC9A3A701D6n, 0x6503080440750644n, 0xDFD395339CDBF4A7n, 0xEF927DBCF00C20F2n, 0x7B32F7D1E03680ECn,
    0xB9FD7620E7316243n, 0x05A7E8A57DB91B77n, 0xB5889C6E15630A75n, 0x4A750A09CE9573F7n, 0xCF464CEC899A2F8An, 0xF538639CE705B824n, 0x3C79A0FF5580EF7Fn, 0xEDE6C87F8477609Dn,
    0x799E81F05BC93F31n, 0x86536B8CF3428A8Cn, 0x97D7374C60087B73n, 0xA246637CFF328532n, 0x043FCAE60CC0EBA0n, 0x920E449535DD359En, 0x70EB093B15B290CCn, 0x73A1921916591CBDn,
    0x56436C9FE1A1AA8Dn, 0xEFAC4B70633B8F81n, 0xBB215798D45DF7AFn, 0x45F20042F24F1768n, 0x930F80F4E8EB7462n, 0xFF6712FFCFD75EA1n, 0xAE623FD67468AA70n, 0xDD2C5BC84BC8D8FCn,
    0x7EED120D54CF2DD9n, 0x22FE545401165F1Cn, 0xC91800E98FB99929n, 0x808BD68E6AC10365n, 0xDEC468145B7605F6n, 0x1BEDE3A3AEF53302n, 0x43539603D6C55602n, 0xAA969B5C691CCB7An,
    0xA87832D392EFEE56n, 0x65942C7B3C7E11AEn, 0xDED2D633CAD004F6n, 0x21F08570F420E565n, 0xB415938D7DA94E3Cn, 0x91B859E59ECB6350n, 0x10CFF333E0ED804An, 0x28AED140BE0BB7DDn,
    0xC5CC1D89724FA456n, 0x5648F680F11A2741n, 0x2D255069F0B7DAB3n, 0x9BC5A38EF729ABD4n, 0xEF2F054308F6A2BCn, 0xAF2042F5CC5C2858n, 0x480412BAB7F5BE2An, 0xAEF3AF4A563DFE43n,
    0x19AFE59AE451497Fn, 0x52593803DFF1E840n, 0xF4F076E65F2CE6F0n, 0x11379625747D5AF3n, 0xBCE5D2248682C115n, 0x9DA4243DE836994Fn, 0x066F70B33FE09017n, 0x4DC4DE189B671A1Cn,
    0x51039AB7712457C3n, 0xC07A3F80C31FB4B4n, 0xB46EE9C5E64A6E7Cn, 0xB3819A42ABE61C87n, 0x21A007933A522A20n, 0x2DF16F761598AA4Fn, 0x763C4A1371B368FDn, 0xF793C46702E086A0n,
    0xD7288E012AEB8D31n, 0xDE336A2A4BC1C44Bn, 0x0BF692B38D079F23n, 0x2C604A7A177326B3n, 0x4850E73E03EB6064n, 0xCFC447F1E53C8E1Bn, 0xB05CA3F564268D99n, 0x9AE182C8BC9474E8n,
    0xA4FC4BD4FC5558CAn, 0xE755178D58FC4E76n, 0x69B97DB1A4C03DFEn, 0xF9B5B7C4ACC67C96n, 0xFC6A82D64B8655FBn, 0x9C684CB6C4D24417n, 0x8EC97D2917456ED0n, 0x6703DF9D2924E97En,
    0xC547F57E42A7444En, 0x78E37644E7CAD29En, 0xFE9A44E9362F05FAn, 0x08BD35CC38336615n, 0x9315E5EB3A129ACEn, 0x94061B871E04DF75n, 0xDF1D9F9D784BA010n, 0x3BBA57B68871B59Dn,
    0xD2B7ADEEDED1F73Fn, 0xF7A255D83BC373F8n, 0xD7F4F2448C0CEB81n, 0xD95BE88CD210FFA7n, 0x336F52F8FF4728E7n, 0xA74049DAC312AC71n, 0xA2F61BB6E437FDB5n, 0x4F2A5CB07F6A35B3n,
    0x87D380BDA5BF7859n, 0x16B9F7E06C453A21n, 0x7BA2484C8A0FD54En, 0xF3A678CAD9A2E38Cn, 0x39B0BF7DDE437BA2n, 0xFCAF55C1BF8A4424n, 0x18FCF680573FA594n, 0x4C0563B89F495AC3n,
    0x40E087931A00930Dn, 0x8CFFA9412EB642C1n, 0x68CA39053261169Fn, 0x7A1EE967D27579E2n, 0x9D1D60E5076F5B6Fn, 0x3810E399B6F65BA2n, 0x32095B6D4AB5F9B1n, 0x35CAB62109DD038An,
    0xA90B24499FCFAFB1n, 0x77A225A07CC2C6BDn, 0x513E5E634C70E331n, 0x4361C0CA3F692F12n, 0xD941ACA44B20A45Bn, 0x528F7C8602C5807Bn, 0x52AB92BEB9613989n, 0x9D1DFA2EFC557F73n,
    0x722FF175F572C348n, 0x1D1260A51107FE97n, 0x7A249A57EC0C9BA2n, 0x04208FE9E8F7F2D6n, 0x5A110C6058B920A0n, 0x0CD9A497658A5698n, 0x56FD23C8F9715A4Cn, 0x284C847B9D887AAEn,
    0x04FEABFBBDB619CBn, 0x742E1E651C60BA83n, 0x9A9632E65904AD3Cn, 0x881B82A13B51B9E2n, 0x506E6744CD974924n, 0xB0183DB56FFC6A79n, 0x0ED9B915C66ED37En, 0x5E11E86D5873D484n,
    0xF678647E3519AC6En, 0x1B85D488D0F20CC5n, 0xDAB9FE6525D89021n, 0x0D151D86ADB73615n, 0xA865A54EDCC0F019n, 0x93C42566AEF98FFBn, 0x99E7AFEABE000731n, 0x48CBFF086DDF285An,
    0x7F9B6AF1EBF78BAFn, 0x58627E1A149BBA21n, 0x2CD16E2ABD791E33n, 0xD363EFF5F0977996n, 0x0CE2A38C344A6EEDn, 0x1A804AADB9CFA741n, 0x907F30421D78C5DEn, 0x501F65EDB3034D07n,
    0x37624AE5A48FA6E9n, 0x957BAF61700CFF4En, 0x3A6C27934E31188An, 0xD49503536ABCA345n, 0x088E049589C432E0n, 0xF943AEE7FEBF21B8n, 0x6C3B8E3E336139D3n, 0x364F6FFA464EE52En,
    0xD60F6DCEDC314222n, 0x56963B0DCA418FC0n, 0x16F50EDF91E513AFn, 0xEF1955914B609F93n, 0x565601C0364E3228n, 0xECB53939887E8175n, 0xBAC7A9A18531294Bn, 0xB344C470397BBA52n,
    0x65D34954DAF3CEBDn, 0xB4B81B3FA97511E2n, 0xB422061193D6F6A7n, 0x071582401C38434Dn, 0x7A13F18BBEDC4FF5n, 0xBC4097B116C524D2n, 0x59B97885E2F2EA28n, 0x99170A5DC3115544n,
    0x6F423357E7C6A9F9n, 0x325928EE6E6F8794n, 0xD0E4366228B03343n, 0x565C31F7DE89EA27n, 0x30F5611484119414n, 0xD873DB391292ED4Fn, 0x7BD94E1D8E17DEBCn, 0xC7D9F16864A76E94n,
    0x947AE053EE56E63Cn, 0xC8C93882F9475F5Fn, 0x3A9BF55BA91F81CAn, 0xD9A11FBB3D9808E4n, 0x0FD22063EDC29FCAn, 0xB3F256D8ACA0B0B9n, 0xB03031A8B4516E84n, 0x35DD37D5871448AFn,
    0xE9F6082B05542E4En, 0xEBFAFA33D7254B59n, 0x9255ABB50D532280n, 0xB9AB4CE57F2D34F3n, 0x693501D628297551n, 0xC62C58F97DD949BFn, 0xCD454F8F19C5126An, 0xBBE83F4ECC2BDECBn,
    0xDC842B7E2819E230n, 0xBA89142E007503B8n, 0xA3BC941D0A5061CBn, 0xE9F6760E32CD8021n, 0x09C7E552BC76492Fn, 0x852F54934DA55CC9n, 0x8107FCCF064FCF56n, 0x098954D51FFF6580n,
    0x23B70EDB1955C4BFn, 0xC330DE426430F69Dn, 0x4715ED43E8A45C0An, 0xA8D7E4DAB780A08Dn, 0x0572B974F03CE0BBn, 0xB57D2E985E1419C7n, 0xE8D9ECBE2CF3D73Fn, 0x2FE4B17170E59750n,
    0x11317BA87905E790n, 0x7FBF21EC8A1F45ECn, 0x1725CABFCB045B00n, 0x964E915CD5E2B207n, 0x3E2B8BCBF016D66Dn, 0xBE7444E39328A0ACn, 0xF85B2B4FBCDE44B7n, 0x49353FEA39BA63B1n,
    0x1DD01AAFCD53486An, 0x1FCA8A92FD719F85n, 0xFC7C95D827357AFAn, 0x18A6A990C8B35EBDn, 0xCCCB7005C6B9C28Dn, 0x3BDBB92C43B17F26n, 0xAA70B5B4F89695A2n, 0xE94C39A54A98307Fn,
    0xB7A0B174CFF6F36En, 0xD4DBA84729AF48ADn, 0x2E18BC1AD9704A68n, 0x2DE0966DAF2F8B1Cn, 0xB9C11D5B1E43A07En, 0x64972D68DEE33360n, 0x94628D38D0C20584n, 0xDBC0D2B6AB90A559n,
    0xD2733C4335C6A72Fn, 0x7E75D99D94A70F4Dn, 0x6CED1983376FA72Bn, 0x97FCAACBF030BC24n, 0x7B77497B32503B12n, 0x8547EDDFB81CCB94n, 0x79999CDFF70902CBn, 0xCFFE1939438E9B24n,
    0x829626E3892D95D7n, 0x92FAE24291F2B3F1n, 0x63E22C147B9C3403n, 0xC678B6D860284A1Cn, 0x5873888850659AE7n, 0x0981DCD296A8736Dn, 0x9F65789A6509A440n, 0x9FF38FED72E9052Fn,
    0xE479EE5B9930578Cn, 0xE7F28ECD2D49EECDn, 0x56C074A581EA17FEn, 0x5544F7D774B14AEFn, 0x7B3F0195FC6F290Fn, 0x12153635B2C0CF57n, 0x7F5126DBBA5E0CA7n, 0x7A76956C3EAFB413n,
    0x3D5774A11D31AB39n, 0x8A1B083821F40CB4n, 0x7B4A38E32537DF62n, 0x950113646D1D6E03n, 0x4DA8979A0041E8A9n, 0x3BC36E078F7515D7n, 0x5D0A12F27AD310D1n, 0x7F9D1A2E1EBE1327n,
    0xDA3A361B1C5157B1n, 0xDCDD7D20903D0C25n, 0x36833336D068F707n, 0xCE68341F79893389n, 0xAB9090168DD05F34n, 0x43954B3252DC25E5n, 0xB438C2B67F98E5E9n, 0x10DCD78E3851A492n,
    0xDBC27AB5447822BFn, 0x9B3CDB65F82CA382n, 0xB67B7896167B4C84n, 0xBFCED1B0048EAC50n, 0xA9119B60369FFEBDn, 0x1FFF7AC80904BF45n, 0xAC12FB171817EEE7n, 0xAF08DA9177DDA93Dn,
    0x1B0CAB936E65C744n, 0xB559EB1D04E5E932n, 0xC37B45B3F8D6F2BAn, 0xC3A9DC228CAAC9E9n, 0xF3B8B6675A6507FFn, 0x9FC477DE4ED681DAn, 0x67378D8ECCEF96CBn, 0x6DD856D94D259236n,
    0xA319CE15B0B4DB31n, 0x073973751F12DD5En, 0x8A8E849EB32781A5n, 0xE1925C71285279F5n, 0x74C04BF1790C0EFEn, 0x4DDA48153C94938An, 0x9D266D6A1CC0542Cn, 0x7440FB816508C4FEn,
    0x13328503DF48229Fn, 0xD6BF7BAEE43CAC40n, 0x4838D65F6EF6748Fn, 0x1E152328F3318DEAn, 0x8F8419A348F296BFn, 0x72C8834A5957B511n, 0xD7A023A73260B45Cn, 0x94EBC8ABCFB56DAEn,
    0x9FC10D0F989993E0n, 0xDE68A2355B93CAE6n, 0xA44CFE79AE538BBEn, 0x9D1D84FCCE371425n, 0x51D2B1AB2DDFB636n, 0x2FD7E4B9E72CD38Cn, 0x65CA5B96B7552210n, 0xDD69A0D8AB3B546Dn,
    0x604D51B25FBF70E2n, 0x73AA8A564FB7AC9En, 0x1A8C1E992B941148n, 0xAAC40A2703D9BEA0n, 0x764DBEAE7FA4F3A6n, 0x1E99B96E70A9BE8Bn, 0x2C5E9DEB57EF4743n, 0x3A938FEE32D29981n,
    0x26E6DB8FFDF5ADFEn, 0x469356C504EC9F9Dn, 0xC8763C5B08D1908Cn, 0x3F6C6AF859D80055n, 0x7F7CC39420A3A545n, 0x9BFB227EBDF4C5CEn, 0x89039D79D6FC5C5Cn, 0x8FE88B57305E2AB6n,
    0xA09E8C8C35AB96DEn, 0xFA7E393983325753n, 0xD6B6D0ECC617C699n, 0xDFEA21EA9E7557E3n, 0xB67C1FA481680AF8n, 0xCA1E3785A9E724E5n, 0x1CFC8BED0D681639n, 0xD18D8549D140CAEAn,
    0x4ED0FE7E9DC91335n, 0xE4DBF0634473F5D2n, 0x1761F93A44D5AEFEn, 0x53898E4C3910DA55n, 0x734DE8181F6EC39An, 0x2680B122BAA28D97n, 0x298AF231C85BAFABn, 0x7983EED3740847D5n,
    0x66C1A2A1A60CD889n, 0x9E17E49642A3E4C1n, 0xEDB454E7BADC0805n, 0x50B704CAB602C329n, 0x4CC317FB9CDDD023n, 0x66B4835D9EAFEA22n, 0x219B97E26FFC81BDn, 0x261E4E4C0A333A9Dn,
    0x1FE2CCA76517DB90n, 0xD7504DFA8816EDBBn, 0xB9571FA04DC089C8n, 0x1DDC0325259B27DEn, 0xCF3F4688801EB9AAn, 0xF4F5D05C10CAB243n, 0x38B6525C21A42B0En, 0x36F60E2BA4FA6800n,
    0xEB3593803173E0CEn, 0x9C4CD6257C5A3603n, 0xAF0C317D32ADAA8An, 0x258E5A80C7204C4Bn, 0x8B889D624D44885Dn, 0xF4D14597E660F855n, 0xD4347F66EC8941C3n, 0xE699ED85B0DFB40Dn,
    0x2472F6207C2D0484n, 0xC2A1E7B5B459AEB5n, 0xAB4F6451CC1D45ECn, 0x63767572AE3D6174n, 0xA59E0BD101731A28n, 0x116D0016CB948F09n, 0x2CF9C8CA052F6E9Fn, 0x0B090A7560A968E3n,
    0xABEEDDB2DDE06FF1n, 0x58EFC10B06A2068Dn, 0xC6E57A78FBD986E0n, 0x2EAB8CA63CE802D7n, 0x14A195640116F336n, 0x7C0828DD624EC390n, 0xD74BBE77E6116AC7n, 0x804456AF10F5FB53n,
    0xEBE9EA2ADF4321C7n, 0x03219A39EE587A30n, 0x49787FEF17AF9924n, 0xA1E9300CD8520548n, 0x5B45E522E4B1B4EFn, 0xB49C3B3995091A36n, 0xD4490AD526F14431n, 0x12A8F216AF9418C2n,
    0x001F837CC7350524n, 0x1877B51E57A764D5n, 0xA2853B80F17F58EEn, 0x993E1DE72D36D310n, 0xB3598080CE64A656n, 0x252F59CF0D9F04BBn, 0xD23C8E176D113600n, 0x1BDA0492E7E4586En,
    0x21E0BD5026C619BFn, 0x3B097ADAF088F94En, 0x8D14DEDB30BE846En, 0xF95CFFA23AF5F6F4n, 0x3871700761B3F743n, 0xCA672B91E9E4FA16n, 0x64C8E531BFF53B55n, 0x241260ED4AD1E87Dn,
    0x106C09B972D2E822n, 0x7FBA195410E5CA30n, 0x7884D9BC6CB569D8n, 0x0647DFEDCD894A29n, 0x63573FF03E224774n, 0x4FC8E9560F91B123n, 0x1DB956E450275779n, 0xB8D91274B9E9D4FBn,
    0xA2EBEE47E2FBFCE1n, 0xD9F1F30CCD97FB09n, 0xEFED53D75FD64E6Bn, 0x2E6D02C36017F67Fn, 0xA9AA4D20DB084E9Bn, 0xB64BE8D8B25396C1n, 0x70CB6AF7C2D5BCF0n, 0x98F076A4F7A2322En,
    0xBF84470805E69B5Fn, 0x94C3251F06F90CF3n, 0x3E003E616A6591E9n, 0xB925A6CD0421AFF3n, 0x61BDD1307C66E300n, 0xBF8D5108E27E0D48n, 0x240AB57A8B888B20n, 0xFC87614BAF287E07n,
    0xEF02CDD06FFDB432n, 0xA1082C0466DF6C0An, 0x8215E577001332C8n, 0xD39BB9C3A48DB6CFn, 0x2738259634305C14n, 0x61CF4F94C97DF93Dn, 0x1B6BACA2AE4E125Bn, 0x758F450C88572E0Bn,
    0x959F587D507A8359n, 0xB063E962E045F54Dn, 0x60E8ED72C0DFF5D1n, 0x7B64978555326F9Fn, 0xFD080D236DA814BAn, 0x8C90FD9B083F4558n, 0x106F72FE81E2C590n, 0x7976033A39F7D952n,
    0xA4EC0132764CA04Bn, 0x733EA705FAE4FA77n, 0xB4D8F77BC3E56167n, 0x9E21F4F903B33FD9n, 0x9D765E419FB69F6Dn, 0xD30C088BA61EA5EFn, 0x5D94337FBFAF7F5Bn, 0x1A4E4822EB4D7A59n,
    0x6FFE73E81B637FB3n, 0xDDF957BC36D8B9CAn, 0x64D0E29EEA8838B3n, 0x08DD9BDFD96B9F63n, 0x087E79E5A57D1D13n, 0xE328E230E3E2B3FBn, 0x1C2559E30F0946BEn, 0x720BF5F26F4D2EAAn,
    0xB0774D261CC609DBn, 0x443F64EC5A371195n, 0x4112CF68649A260En, 0xD813F2FAB7F5C5CAn, 0x660D3257380841EEn, 0x59AC2C7873F910A3n, 0xE846963877671A17n, 0x93B633ABFA3469F8n,
    0xC0C0F5A60EF4CDCFn, 0xCAF21ECD4377B28Cn, 0x57277707199B8175n, 0x506C11B9D90E8B1Dn, 0xD83CC2687A19255Fn, 0x4A29C6465A314CD1n, 0xED2DF21216235097n, 0xB5635C95FF7296E2n,
    0x22AF003AB672E811n, 0x52E762596BF68235n, 0x9AEBA33AC6ECC6B0n, 0x944F6DE09134DFB6n, 0x6C47BEC883A7DE39n, 0x6AD047C430A12104n, 0xA5B1CFDBA0AB4067n, 0x7C45D833AFF07862n,
    0x5092EF950A16DA0Bn, 0x9338E69C052B8E7Bn, 0x455A4B4CFE30E3F5n, 0x6B02E63195AD0CF8n, 0x6B17B224BAD6BF27n, 0xD1E0CCD25BB9C169n, 0xDE0C89A556B9AE70n, 0x50065E535A213CF6n,
    0x9C1169FA2777B874n, 0x78EDEFD694AF1EEDn, 0x6DC93D9526A50E68n, 0xEE97F453F06791EDn, 0x32AB0EDB696703D3n, 0x3A6853C7E70757A7n, 0x31865CED6120F37Dn, 0x67FEF95D92607890n,
    0x1F2B1D1F15F6DC9Cn, 0xB69E38A8965C6B65n, 0xAA9119FF184CCCF4n, 0xF43C732873F24C13n, 0xFB4A3D794A9A80D2n, 0x3550C2321FD6109Cn, 0x371F77E76BB8417En, 0x6BFA9AAE5EC05779n,
    0xCD04F3FF001A4778n, 0xE3273522064480CAn, 0x9F91508BFFCFC14An, 0x049A7F41061A9E60n, 0xFCB6BE43A9F2FE9Bn, 0x08DE8A1C7797DA9Bn, 0x8F9887E6078735A1n, 0xB5B4071DBFC73A66n,
    0x230E343DFBA08D33n, 0x43ED7F5A0FAE657Dn, 0x3A88A0FBBCB05C63n, 0x21874B8B4D2DBC4Fn, 0x1BDEA12E35F6A8C9n, 0x53C065C6C8E63528n, 0xE34A1D250E7A8D6Bn, 0xD6B04D3B7651DD7En,
    0x5E90277E7CB39E2Dn, 0x2C046F22062DC67Dn, 0xB10BB459132D0A26n, 0x3FA9DDFB67E2F199n, 0x0E09B88E1914F7AFn, 0x10E8B35AF3EEAB37n, 0x9EEDECA8E272B933n, 0xD4C718BC4AE8AE5Fn,
    0x81536D601170FC20n, 0x91B534F885818A06n, 0xEC8177F83F900978n, 0x190E714FADA5156En, 0xB592BF39B0364963n, 0x89C350C893AE7DC1n, 0xAC042E70F8B383F2n, 0xB49B52E587A1EE60n,
    0xFB152FE3FF26DA89n, 0x3E666E6F69AE2C15n, 0x3B544EBE544C19F9n, 0xE805A1E290CF2456n, 0x24B33C9D7ED25117n, 0xE74733427B72F0C1n, 0x0A804D18B7097475n, 0x57E3306D881EDB4Fn,
    0x4AE7D6A36EB5DBCBn, 0x2D8D5432157064C8n, 0xD1E649DE1E7F268Bn, 0x8A328A1CEDFE552Cn, 0x07A3AEC79624C7DAn, 0x84547DDC3E203C94n, 0x990A98FD5071D263n, 0x1A4FF12616EEFC89n,
    0xF6F7FD1431714200n, 0x30C05B1BA332F41Cn, 0x8D2636B81555A786n, 0x46C9FEB55D120902n, 0xCCEC0A73B49C9921n, 0x4E9D2827355FC492n, 0x19EBB029435DCB0Fn, 0x4659D2B743848A2Cn,
    0x963EF2C96B33BE31n, 0x74F85198B05A2E7Dn, 0x5A0F544DD2B1FB18n, 0x03727073C2E134B1n, 0xC7F6AA2DE59AEA61n, 0x352787BAA0D7C22Fn, 0x9853EAB63B5E0B35n, 0xABBDCDD7ED5C0860n,
    0xCF05DAF5AC8D77B0n, 0x49CAD48CEBF4A71En, 0x7A4C10EC2158C4A6n, 0xD9E92AA246BF719En, 0x13AE978D09FE5557n, 0x730499AF921549FFn, 0x4E4B705B92903BA4n, 0xFF577222C14F0A3An,
    0x55B6344CF97AAFAEn, 0xB862225B055B6960n, 0xCAC09AFBDDD2CDB4n, 0xDAF8E9829FE96B5Fn, 0xB5FDFC5D3132C498n, 0x310CB380DB6F7503n, 0xE87FBB46217A360En, 0x2102AE466EBB1148n,
    0xF8549E1A3AA5E00Dn, 0x07A69AFDCC42261An, 0xC4C118BFE78FEAAEn, 0xF9F4892ED96BD438n, 0x1AF3DBE25D8F45DAn, 0xF5B4B0B0D2DEEEB4n, 0x962ACEEFA82E1C84n, 0x046E3ECAAF453CE9n,
    0xF05D129681949A4Cn, 0x964781CE734B3C84n, 0x9C2ED44081CE5FBDn, 0x522E23F3925E319En, 0x177E00F9FC32F791n, 0x2BC60A63A6F3B3F2n, 0x222BBFAE61725606n, 0x486289DDCC3D6780n,
    0x7DC7785B8EFDFC80n, 0x8AF38731C02BA980n, 0x1FAB64EA29A2DDF7n, 0xE4D9429322CD065An, 0x9DA058C67844F20Cn, 0x24C0E332B70019B0n, 0x233003B5A6CFE6ADn, 0xD586BD01C5C217F6n,
    0x5E5637885F29BC2Bn, 0x7EBA726D8C94094Bn, 0x0A56A5F0BFE39272n, 0xD79476A84EE20D06n, 0x9E4C1269BAA4BF37n, 0x17EFEE45B0DEE640n, 0x1D95B0A5FCF90BC6n, 0x93CBE0B699C2585Dn,
    0x65FA4F227A2B6D79n, 0xD5F9E858292504D5n, 0xC2B5A03F71471A6Fn, 0x59300222B4561E00n, 0xCE2F8642CA0712DCn, 0x7CA9723FBB2E8988n, 0x2785338347F2BA08n, 0xC61BB3A141E50E8Cn,
    0x150F361DAB9DEC26n, 0x9F6A419D382595F4n, 0x64A53DC924FE7AC9n, 0x142DE49FFF7A7C3Dn, 0x0C335248857FA9E7n, 0x0A9C32D5EAE45305n, 0xE6C42178C4BBB92En, 0x71F1CE2490D20B07n,
    0xF1BCC3D275AFE51An, 0xE728E8C83C334074n, 0x96FBF83A12884624n, 0x81A1549FD6573DA5n, 0x5FA7867CAF35E149n, 0x56986E2EF3ED091Bn, 0x917F1DD5F8886C61n, 0xD20D8C88C8FFE65Fn,
    0x31D71DCE64B2C310n, 0xF165B587DF898190n, 0xA57E6339DD2CF3A0n, 0x1EF6E6DBB1961EC9n, 0x70CC73D90BC26E24n, 0xE21A6B35DF0C3AD7n, 0x003A93D8B2806962n, 0x1C99DED33CB890A1n,
    0xCF3145DE0ADD4289n, 0xD0E4427A5514FB72n, 0x77C621CC9FB3A483n, 0x67A34DAC4356550Bn, 0xF8D626AAAF278509n
]);

const POLYGLOT_PIECE_INDEX = Object.freeze({
    p: 0, P: 1, n: 2, N: 3, b: 4, B: 5, r: 6, R: 7, q: 8, Q: 9, k: 10, K: 11
});

const MASK_64 = 0xFFFFFFFFFFFFFFFFn;

function getPieceFromFenRank(rankStr, targetFile) {
    let f = 0;
    for (const ch of rankStr) {
        if (ch >= '1' && ch <= '8') {
            const n = Number(ch);
            if (targetFile >= f && targetFile < f + n) return null;
            f += n;
        } else {
            if (f === targetFile) return ch;
            f++;
        }
    }
    return null;
}

/**
 * Computes the exact 64-bit Polyglot Zobrist hash (`BigInt`) for any standard FEN.
 * Matches `rodent.bin` (`0x463b96181691fc9c` on starting position) byte-for-byte.
 */
export function computePolyglotZobrist64(fen) {
    if (typeof fen !== 'string') return null;
    const fields = fen.trim().split(/\s+/);
    if (fields.length < 4) return null;
    const [boardFen, turn, castling, ep] = fields;
    if (!/^[wb]$/.test(turn)) return null;
    const ranks = boardFen.split('/');
    if (ranks.length !== 8) return null;

    let key = 0n;
    for (let fenRank = 0; fenRank < 8; fenRank++) {
        let file = 0;
        for (const ch of ranks[fenRank]) {
            if (ch >= '1' && ch <= '8') {
                file += Number(ch);
                if (file > 8) return null;
                continue;
            }
            const pIdx = POLYGLOT_PIECE_INDEX[ch];
            if (pIdx === undefined || file >= 8) return null;
            const sq = ((7 - fenRank) << 3) | file;
            key ^= POLYGLOT_RANDOM64[pIdx * 64 + sq];
            file++;
        }
        if (file !== 8) return null;
    }

    if (castling && castling !== '-') {
        if (castling.includes('K')) key ^= POLYGLOT_RANDOM64[768];
        if (castling.includes('Q')) key ^= POLYGLOT_RANDOM64[769];
        if (castling.includes('k')) key ^= POLYGLOT_RANDOM64[770];
        if (castling.includes('q')) key ^= POLYGLOT_RANDOM64[771];
    }

    if (ep && /^[a-h][36]$/.test(ep)) {
        const epFile = ep.charCodeAt(0) - 97;
        const epRank = Number(ep[1]) - 1;
        const pawnRank = turn === 'w' ? epRank - 1 : epRank + 1;
        if (pawnRank >= 0 && pawnRank <= 7) {
            const fenRank = 7 - pawnRank;
            const wantPawn = turn === 'w' ? 'P' : 'p';
            const left = epFile > 0 ? getPieceFromFenRank(ranks[fenRank], epFile - 1) : null;
            const right = epFile < 7 ? getPieceFromFenRank(ranks[fenRank], epFile + 1) : null;
            if (left === wantPawn || right === wantPawn) {
                key ^= POLYGLOT_RANDOM64[772 + epFile];
            }
        }
    }

    if (turn === 'w') key ^= POLYGLOT_RANDOM64[780];
    return key & MASK_64;
}

const PROMO_ENCODE = Object.freeze({ '': 0, n: 1, b: 2, r: 3, q: 4 });
const PROMO_DECODE = Object.freeze(['', 'n', 'b', 'r', 'q']);

/**
 * Compact 16-bit UCI move codec (`0` = null move; `1..32767` = exact `from` + `to` + `promo`).
 */
export function encodeUci16(uci) {
    if (typeof uci !== 'string' || uci.length < 4) return 0;
    const f1 = uci.charCodeAt(0) - 97, r1 = Number(uci[1]) - 1;
    const f2 = uci.charCodeAt(2) - 97, r2 = Number(uci[3]) - 1;
    if (f1 < 0 || f1 > 7 || r1 < 0 || r1 > 7 || f2 < 0 || f2 > 7 || r2 < 0 || r2 > 7) return 0;
    const promo = PROMO_ENCODE[(uci[4] || '').toLowerCase()] || 0;
    return (((promo & 7) << 12) | ((r1 & 7) << 9) | ((f1 & 7) << 6) | ((r2 & 7) << 3) | (f2 & 7)) || 0;
}

export function decodeUci16(code) {
    if (!code) return '';
    const f2 = code & 7;
    const r2 = (code >>> 3) & 7;
    const f1 = (code >>> 6) & 7;
    const r1 = (code >>> 9) & 7;
    const promo = PROMO_DECODE[(code >>> 12) & 7] || '';
    return `${FILES[f1]}${r1 + 1}${FILES[f2]}${r2 + 1}${promo}`;
}

/**
 * Normalizes Polyglot's king-captures-rook castling move (`e1h1`/`e1a1`/`e8h8`/`e8a8`) to standard UCI (`e1g1`/`e1c1`/etc.).
 */
export function normalizePolyglotMoveToUci(encodedMove, fen) {
    const f2 = encodedMove & 7;
    const r2 = (encodedMove >>> 3) & 7;
    const f1 = (encodedMove >>> 6) & 7;
    const r1 = (encodedMove >>> 9) & 7;
    const promo = PROMO_DECODE[(encodedMove >>> 12) & 7] || '';
    const from = `${FILES[f1]}${r1 + 1}`;
    let to = `${FILES[f2]}${r2 + 1}`;
    const board = safeChess(fen);
    const king = board?.get(from);
    if (king && king.type === 'k') {
        if (from === 'e1' && to === 'h1') to = 'g1';
        else if (from === 'e1' && to === 'a1') to = 'c1';
        else if (from === 'e8' && to === 'h8') to = 'g8';
        else if (from === 'e8' && to === 'a8') to = 'c8';
    }
    return `${from}${to}${promo}`;
}

/**
 * 20 Strategic Salience Themes predicted by `StrategicSalienceModel`.
 */
export const STRATEGIC_THEMES = Object.freeze([
    'DEVELOP_AND_CASTLE',         // 0
    'CENTRAL_SPACE_CONTROL',      // 1
    'OPPOSITE_CASTLING_STORM',    // 2
    'KINGSIDE_ATTACK_BUILDUP',    // 3
    'QUEENSIDE_MINORITY_PRESSURE',// 4
    'OPEN_FILE_ROOK_CONTROL',     // 5
    'SEVENTH_RANK_INVASION',      // 6
    'OUTPOST_KNIGHT_ANCHOR',      // 7
    'BISHOP_PAIR_OPEN_LINES',     // 8
    'BAD_BISHOP_IMPROVEMENT',     // 9
    'PAWN_CHAIN_BASE_BREAK',      // 10
    'ISOLATED_PAWN_BLOCKADE',     // 11
    'PASSED_PAWN_PUSH',           // 12
    'SIMPLIFY_MATERIAL_LEAD',     // 13
    'COMPLICATE_MATERIAL_DEFICIT',// 14
    'REROUTE_PASSIVE_PIECE',      // 15
    'KING_SAFETY_CONSOLIDATION',  // 16
    'ENDGAME_KING_CENTRALIZATION',// 17
    'ROOK_BEHIND_PASSED_PAWN',    // 18
    'CALM_MANEUVERING_BALANCE'    // 19
]);

/**
 * Extracts a normalized `Float32Array(32)` structural fingerprint from `perspectiveColor`'s view.
 * Color-invariant under 180° color+rank mirror so White & Black lessons retrieve symmetrically!
 */
export function extractArchetypeFingerprint32(fen, perspectiveColor = null) {
    const out = new Float32Array(32);
    const board = safeChess(fen);
    if (!board) return out;
    const me = perspectiveColor || board.turn();
    const opp = otherColor(me);
    const pieces = listPieces(board);

    const relRank = (sq, side) => (side === 'w' ? Number(sq[1]) : 9 - Number(sq[1]));

    let myP = 0, myN = 0, myB = 0, myR = 0, myQ = 0;
    let opP = 0, opN = 0, opB = 0, opR = 0, opQ = 0;
    let myKingFile = 4, myKingRelRank = 1, opKingFile = 4, opKingRelRank = 1;
    let myPassed = 0, opPassed = 0, myIso = 0, opIso = 0;

    const myPawnFiles = new Uint8Array(8);
    const opPawnFiles = new Uint8Array(8);

    for (const p of pieces) {
        const f = FILES.indexOf(p.sq[0]);
        if (p.color === me) {
            if (p.type === 'p') {
                myP++;
                myPawnFiles[f]++;
                if (isPassedPawn(board, p.sq)) myPassed++;
                if (isIsolatedPawn(board, p.sq)) myIso++;
            } else if (p.type === 'n') myN++;
            else if (p.type === 'b') myB++;
            else if (p.type === 'r') myR++;
            else if (p.type === 'q') myQ++;
            else if (p.type === 'k') { myKingFile = f; myKingRelRank = relRank(p.sq, me); }
        } else {
            if (p.type === 'p') {
                opP++;
                opPawnFiles[f]++;
                if (isPassedPawn(board, p.sq)) opPassed++;
                if (isIsolatedPawn(board, p.sq)) opIso++;
            } else if (p.type === 'n') opN++;
            else if (p.type === 'b') opB++;
            else if (p.type === 'r') opR++;
            else if (p.type === 'q') opQ++;
            else if (p.type === 'k') { opKingFile = f; opKingRelRank = relRank(p.sq, opp); }
        }
    }

    let openFiles = 0, myHalfOpen = 0, opHalfOpen = 0;
    for (let f = 0; f < 8; f++) {
        if (myPawnFiles[f] === 0 && opPawnFiles[f] === 0) openFiles++;
        else if (myPawnFiles[f] === 0) myHalfOpen++;
        else if (opPawnFiles[f] === 0) opHalfOpen++;
    }

    const myMat = myP + 3 * (myN + myB) + 5 * myR + 9 * myQ;
    const opMat = opP + 3 * (opN + opB) + 5 * opR + 9 * opQ;
    const totalNonPawn = 3 * (myN + myB + opN + opB) + 5 * (myR + opR) + 9 * (myQ + opQ);

    out[0] = myP / 8;
    out[1] = myN / 2;
    out[2] = myB / 2;
    out[3] = myR / 2;
    out[4] = myQ;
    out[5] = opP / 8;
    out[6] = opN / 2;
    out[7] = opB / 2;
    out[8] = opR / 2;
    out[9] = opQ;
    out[10] = Math.max(-1, Math.min(1, (myMat - opMat) / 10));
    out[11] = Math.min(1, totalNonPawn / 62); // game phase (1 = full opening, 0 = K+P endgame)
    out[12] = myKingFile / 7;
    out[13] = myKingRelRank / 8;
    out[14] = opKingFile / 7;
    out[15] = opKingRelRank / 8;
    out[16] = (myKingFile >= 5 && opKingFile <= 2) || (myKingFile <= 2 && opKingFile >= 5) ? 1 : 0; // opposite castling
    out[17] = openFiles / 8;
    out[18] = myHalfOpen / 8;
    out[19] = opHalfOpen / 8;
    out[20] = myPassed / 3;
    out[21] = opPassed / 3;
    out[22] = myIso / 3;
    out[23] = opIso / 3;
    // Central pawn profile (c, d, e, f files)
    for (let i = 0; i < 4; i++) {
        out[24 + i] = Math.min(1, myPawnFiles[2 + i]);
        out[28 + i] = Math.min(1, opPawnFiles[2 + i]);
    }
    return out;
}

/**
 * Extracts a `Float32Array(36)` classical position vector for `StrategicSalienceModel` & `BlunderHazardClassifier`.
 */
export function extractPositionFeatures36(fen, perspectiveColor = null) {
    const vec = new Float32Array(36);
    const board = safeChess(fen);
    if (!board) return vec;
    const me = perspectiveColor || board.turn();
    const opp = otherColor(me);
    const fp32 = extractArchetypeFingerprint32(fen, me);
    vec.set(fp32, 0);

    const all = listPieces(board);
    const homeRank = me === 'w' ? 1 : 8;
    const undevel = all.filter(p => p.color === me && (p.type === 'n' || p.type === 'b') && Number(p.sq[1]) === homeRank).length;
    const castlingStr = board.fen().split(/\s+/)[2] || '-';
    const hasCastleRight = castlingStr.includes(me === 'w' ? 'K' : 'k') || castlingStr.includes(me === 'w' ? 'Q' : 'q');
    const inCheck = board.turn() === me && board.in_check() ? 1 : 0;
    let hasOutpost = 0;
    for (const r of (me === 'w' ? [5, 6] : [4, 3])) {
        for (const f of ['c', 'd', 'e', 'f']) {
            if (isOutpostSquare(board, `${f}${r}`, me)) { hasOutpost = 1; break; }
        }
        if (hasOutpost) break;
    }

    vec[32] = undevel / 4;
    vec[33] = hasCastleRight ? 1 : 0;
    vec[34] = inCheck;
    vec[35] = hasOutpost;
    return vec;
}

/**
 * Extracts a `Float32Array(48)` feature vector for candidate move `mv` (verbose chess.js move object)
 * to drive `HumanTemptationMLP` (distilled Maia human move prior).
 */
export function extractMoveFeatures48(fen, mv, posFeatures36 = null) {
    const x = new Float32Array(48);
    const board = safeChess(fen);
    if (!board || !mv) return x;
    const mover = mv.color || board.turn();
    const opp = otherColor(mover);
    const pf = posFeatures36 || extractPositionFeatures36(fen, mover);

    // Piece one-hot [0..5]
    const pOrder = ['p', 'n', 'b', 'r', 'q', 'k'];
    const pIdx = pOrder.indexOf(mv.piece);
    if (pIdx >= 0) x[pIdx] = 1;

    // Captured piece one-hot [6..10]
    if (mv.captured) {
        const cIdx = pOrder.indexOf(mv.captured);
        if (cIdx >= 0 && cIdx < 5) x[6 + cIdx] = 1;
    }

    const f1 = FILES.indexOf(mv.from[0]), r1 = mover === 'w' ? Number(mv.from[1]) : (9 - Number(mv.from[1]));
    const f2 = FILES.indexOf(mv.to[0]), r2 = mover === 'w' ? Number(mv.to[1]) : (9 - Number(mv.to[1]));
    const centerBefore = Math.abs(3.5 - f1) + Math.abs(4.5 - r1);
    const centerAfter = Math.abs(3.5 - f2) + Math.abs(4.5 - r2);

    let see = 0;
    const destAttackersBefore = geometricAttackers(board, mv.to, opp);
    if (mv.captured || destAttackersBefore.length > 0) {
        try { see = pinAwareSee(board.fen(), mv.from, mv.to); } catch { see = 0; }
    }

    const givesMate = mv.san.includes('#') ? 1 : 0;
    const givesCheck = (givesMate || mv.san.includes('+')) ? 1 : 0;
    const originAttacked = geometricAttackers(board, mv.from, opp).length;
    board.move(mv);
    const destAttacked = geometricAttackers(board, mv.to, opp).length;
    const destDefended = geometricAttackers(board, mv.to, mover).length;
    const landsOnOutpost = ((mv.piece === 'n' || mv.piece === 'b') && isOutpostSquare(board, mv.to, mover)) ? 1 : 0;
    board.undo();

    x[11] = mv.captured ? 1 : 0;
    x[12] = givesCheck;
    x[13] = givesMate;
    x[14] = mv.promotion ? 1 : 0;
    x[15] = (mv.san === 'O-O' || mv.san === 'O-O-O') ? 1 : 0;
    x[16] = Math.max(-1, Math.min(1, see / 9));
    x[17] = see >= 0 ? 1 : 0;
    x[18] = see < 0 ? 1 : 0;
    x[19] = f1 / 7;
    x[20] = r1 / 8;
    x[21] = f2 / 7;
    x[22] = r2 / 8;
    x[23] = (r2 - r1) / 7; // forward progress
    x[24] = (centerBefore - centerAfter) / 6; // centralization gain
    x[25] = Math.min(1, destAttacked / 3);
    x[26] = Math.min(1, destDefended / 3);
    x[27] = Math.min(1, originAttacked / 3);
    x[28] = (r1 === 1 && (mv.piece === 'n' || mv.piece === 'b')) ? 1 : 0; // develops minor piece
    x[29] = landsOnOutpost;
    x[30] = (mv.piece === 'p' && f2 >= 2 && f2 <= 5 && r2 >= 4) ? 1 : 0; // central pawn push
    x[31] = (mv.piece === 'r' && (f2 === 3 || f2 === 4)) ? 1 : 0; // central rook file

    // Embed 16 global context features [32..47]
    for (let i = 0; i < 16; i++) {
        x[32 + i] = pf[10 + i] || 0;
    }
    return x;
}

/**
 * Decodes IEEE-754 Float16 (`Uint16Array`) tensor into `Float32Array` once at pack load time.
 */
export function decodeFloat16Array(u16) {
    const out = new Float32Array(u16.length);
    for (let i = 0; i < u16.length; i++) {
        const h = u16[i];
        const s = (h & 0x8000) ? -1 : 1;
        const e = (h >>> 10) & 0x1F;
        const f = h & 0x03FF;
        if (e === 0) out[i] = s * Math.pow(2, -14) * (f / 1024);
        else if (e === 0x1F) out[i] = f ? 0 : s * 65504;
        else out[i] = s * Math.pow(2, e - 15) * (1 + f / 1024);
    }
    return out;
}

export function encodeFloat16Array(f32) {
    const u16 = new Uint16Array(f32.length);
    const fBuf = new Float32Array(1);
    const iBuf = new Uint32Array(fBuf.buffer);
    for (let i = 0; i < f32.length; i++) {
        fBuf[0] = f32[i];
        const x = iBuf[0];
        const sign = (x >>> 16) & 0x8000;
        let exp = ((x >>> 23) & 0xFF) - 127 + 15;
        let mant = (x >>> 13) & 0x03FF;
        if (exp <= 0) {
            u16[i] = sign;
        } else if (exp >= 31) {
            u16[i] = sign | 0x7BFF;
        } else {
            u16[i] = sign | (exp << 10) | mant;
        }
    }
    return u16;
}

/**
 * Pure-JS Dense ReLU MLP forward pass (`layers = [{ inDim, outDim, W, b, activation }]`).
 */
export function forwardMlp(x, layers) {
    let cur = x;
    for (let li = 0; li < layers.length; li++) {
        const { inDim, outDim, W, b, activation } = layers[li];
        const next = new Float32Array(outDim);
        for (let o = 0; o < outDim; o++) {
            let sum = b[o] || 0;
            const rowOffset = o * inDim;
            for (let k = 0; k < inDim; k++) {
                sum += W[rowOffset + k] * cur[k];
            }
            if (activation === 'relu') {
                next[o] = sum > 0 ? sum : 0;
            } else if (activation === 'sigmoid') {
                next[o] = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, sum))));
            } else {
                next[o] = sum;
            }
        }
        cur = next;
    }
    return cur;
}

// Active loaded distilled weights (populated by `knowledge-loader.js` from `distilled-ml-weights.bin`).
let activeDistilledModels = null;

export function setDistilledModels(models) {
    activeDistilledModels = models;
}

export function getDistilledModels() {
    return activeDistilledModels;
}

const _rankTemptationCache = new Map();

/**
 * Normalizes a human Elo rating (`700..2300`) into `[0, 1]` for multi-Elo MLP conditioning.
 */
export function normalizeEloFeature(elo = 1500) {
    const val = Number.isFinite(Number(elo)) ? Number(elo) : 1500;
    return Math.max(0, Math.min(1, (val - 700) / 1600));
}

export function extractPositionFeatures37(fen, perspectiveColor = null, elo = 1500) {
    const x36 = extractPositionFeatures36(fen, perspectiveColor);
    const x37 = new Float32Array(37);
    x37.set(x36, 0);
    x37[36] = normalizeEloFeature(elo);
    return x37;
}

export function extractMoveFeatures49(fen, moveVerbose, precomputedPosFeat = null, elo = 1500) {
    const x48 = extractMoveFeatures48(fen, moveVerbose, precomputedPosFeat);
    const x49 = new Float32Array(49);
    x49.set(x48, 0);
    x49[48] = normalizeEloFeature(elo);
    return x49;
}

/**
 * Ranks all legal moves in `fen` by predicted Human Eye-Appeal $P_{\text{human}}(m \mid s, \text{elo})$.
 * Uses trained `HumanTemptationMLP` weights when loaded (`inDim = 49` multi-Elo or `48` legacy),
 * or calibrated analytical prior before pack load.
 */
export function rankMovesByHumanTemptation(fen, { elo = 1500 } = {}) {
    const eloBucket = Math.round((Number.isFinite(Number(elo)) ? Number(elo) : 1500) / 200) * 200;
    const cacheKey = `${fen}|${activeDistilledModels ? 1 : 0}|${eloBucket}`;
    if (_rankTemptationCache.has(cacheKey)) return _rankTemptationCache.get(cacheKey);
    const board = safeChess(fen);
    if (!board) return [];
    const legal = board.moves({ verbose: true });
    if (!legal.length) return [];

    const posFeat = extractPositionFeatures36(fen, board.turn());
    const mlp = activeDistilledModels?.humanTemptationMlp || null;
    const wantsElo = Boolean(mlp?.[0]?.inDim === 49);
    const eloNorm = normalizeEloFeature(eloBucket);

    const logits = new Float32Array(legal.length);
    let maxLogit = -1e9;
    for (let i = 0; i < legal.length; i++) {
        const mv = legal[i];
        const feat48 = extractMoveFeatures48(fen, mv, posFeat);
        let logit;
        if (mlp) {
            if (wantsElo) {
                const feat49 = new Float32Array(49);
                feat49.set(feat48, 0);
                feat49[48] = eloNorm;
                logit = forwardMlp(feat49, mlp)[0];
            } else {
                logit = forwardMlp(feat48, mlp)[0];
            }
        } else {
            // Calibrated human heuristic prior (captures, checks, castling, minor development, SEE safety)
            const seePenalty = eloBucket < 1200 ? 1.15 : (eloBucket > 1750 ? 1.95 : 1.55);
            logit = feat48[11] * 1.45
                + feat48[12] * 1.15
                + feat48[13] * 4.0
                + feat48[15] * 1.65
                + feat48[16] * 2.4
                + feat48[17] * 0.85
                - feat48[18] * seePenalty
                + feat48[24] * 0.95
                + feat48[28] * 1.05
                + feat48[29] * 0.9
                + feat48[30] * 0.85
                + feat48[27] * 0.65;
        }
        logits[i] = logit;
        if (logit > maxLogit) maxLogit = logit;
    }

    let sumExp = 0;
    const probs = new Float32Array(legal.length);
    for (let i = 0; i < legal.length; i++) {
        const e = Math.exp(Math.max(-20, logits[i] - maxLogit));
        probs[i] = e;
        sumExp += e;
    }

    const ranked = legal.map((mv, i) => ({
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion || ''}`,
        from: mv.from,
        to: mv.to,
        piece: mv.piece,
        captured: mv.captured || null,
        promotion: mv.promotion || null,
        humanProb: Number((probs[i] / (sumExp || 1)).toFixed(4)),
        logit: Number(logits[i].toFixed(3))
    }));
    ranked.sort((a, b) => b.humanProb - a.humanProb || a.uci.localeCompare(b.uci));
    if (_rankTemptationCache.size > 64) _rankTemptationCache.clear();
    _rankTemptationCache.set(cacheKey, ranked);
    return ranked;
}

/**
 * Predicts top governing strategic themes for `fen` from `perspectiveColor`'s view.
 */
export function predictStrategicThemes(fen, perspectiveColor = null) {
    const board = safeChess(fen);
    if (!board) return [];
    const me = perspectiveColor || board.turn();
    const x = extractPositionFeatures36(fen, me);
    const mlp = activeDistilledModels?.strategicSalienceMlp || null;

    let scores;
    if (mlp) {
        scores = forwardMlp(x, mlp);
    } else {
        scores = new Float32Array(STRATEGIC_THEMES.length);
        const phase = x[11];
        scores[0] = (x[32] * 2.2 + x[33] * 1.6) * phase; // DEVELOP_AND_CASTLE
        scores[1] = phase * (1.2 - Math.abs(x[25] + x[26] - 1));
        scores[2] = x[16] * 3.0 * phase; // OPPOSITE_CASTLING_STORM
        scores[3] = (x[4] > 0 ? 1.1 : 0.2) * (x[14] >= 0.7 ? 1.0 : 0.3);
        scores[4] = x[19] * 1.5 * phase;
        scores[5] = (x[17] + x[18]) * 2.1 * (x[3] > 0 ? 1 : 0); // OPEN_FILE_ROOK_CONTROL
        scores[6] = (x[3] > 0 && phase < 0.65) ? 1.2 : 0.2;
        scores[7] = x[35] * (x[1] > 0 ? 2.4 : 0.5); // OUTPOST_KNIGHT_ANCHOR
        scores[8] = (x[2] >= 1 ? 1.8 : 0) * (x[17] + 0.4);
        scores[10] = (1 - x[17]) * 1.4 * phase;
        scores[11] = (x[23] > 0 ? 1.7 : 0.1);
        scores[12] = x[20] * 3.2; // PASSED_PAWN_PUSH
        scores[13] = x[10] >= 0.2 ? x[10] * 3.5 : 0; // SIMPLIFY_MATERIAL_LEAD
        scores[14] = x[10] <= -0.2 ? (-x[10]) * 3.2 : 0; // COMPLICATE_MATERIAL_DEFICIT
        scores[15] = x[32] > 0 ? 1.4 : 0.7;
        scores[16] = x[34] * 3.5;
        scores[17] = (1 - phase) * 2.6; // ENDGAME_KING_CENTRALIZATION
        scores[18] = (1 - phase) * x[20] * (x[3] > 0 ? 2.8 : 0);
        scores[19] = 0.85;
    }

    const items = STRATEGIC_THEMES.map((theme, idx) => ({
        id: idx,
        theme,
        score: Number((scores[idx] ?? 0).toFixed(4))
    }));
    items.sort((a, b) => b.score - a.score);
    return items;
}

/**
 * Predicts Human Blunder Hazard (`0..1`): how likely a real human at `elo` is to step on a tactical landmine here.
 * Used to suppress false-alarm automatic warnings on calm positions like `10...O-O`!
 */
export function predictBlunderHazard(fen, { topLines = [], elo = 1500 } = {}) {
    const board = safeChess(fen);
    if (!board) return 0;
    const mlp = activeDistilledModels?.blunderHazardMlp || null;
    const x = mlp?.[0]?.inDim === 37
        ? extractPositionFeatures37(fen, board.turn(), elo)
        : extractPositionFeatures36(fen, board.turn());
    let baseHazard = mlp ? forwardMlp(x, mlp)[0] : (x[34] * 0.55 + x[16] * 0.18 + (1 - x[33]) * 0.05);

    if (topLines.length >= 2) {
        const cp0 = Number(topLines[0]?.score?.cp ?? topLines[0]?.cp ?? 0);
        const cp1 = Number(topLines[1]?.score?.cp ?? topLines[1]?.cp ?? cp0);
        const drop = Math.max(0, cp0 - cp1);
        if (drop >= 160) baseHazard = Math.max(baseHazard, 0.78);
        else if (drop <= 30 && !board.in_check()) baseHazard = Math.min(baseHazard, 0.18);
    }
    return Number(Math.max(0, Math.min(1, baseHazard)).toFixed(4));
}

/**
 * Cosine / L2 K-Nearest-Neighbor search over packed 32-dim Uint8 quantized book fingerprints (< 0.25 ms).
 */
export function searchNearestBookArchetypes(fen, perspectiveColor, packedFingerprintsU8, count, k = 3) {
    if (!packedFingerprintsU8 || count <= 0) return [];
    const query = extractArchetypeFingerprint32(fen, perspectiveColor);
    const best = [];
    for (let i = 0; i < count; i++) {
        const base = i * 32;
        // Material & phase gate (dims 10 and 11) so openings never match K+P endgames
        const phaseDiff = Math.abs(query[11] - (packedFingerprintsU8[base + 11] / 255));
        if (phaseDiff > 0.35) continue;
        let distSq = 0;
        for (let d = 0; d < 32; d++) {
            const v = d === 10
                ? ((packedFingerprintsU8[base + d] / 127.5) - 1)
                : (packedFingerprintsU8[base + d] / 255);
            const diff = query[d] - v;
            const w = (d === 11 || d === 16 || d >= 20) ? 1.8 : 1.0;
            distSq += w * diff * diff;
        }
        if (best.length < k || distSq < best[best.length - 1].distSq) {
            best.push({ index: i, distSq: Number(distSq.toFixed(4)) });
            best.sort((a, b) => a.distSq - b.distSq);
            if (best.length > k) best.pop();
        }
    }
    return best;
}
