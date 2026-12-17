<script lang="ts">
  import { DBState } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
  import Button from '../../../UI/components/Button.svelte'
  import Accordion from '../../../UI/components/Accordion.svelte'
  const characterSets = [
    'Latn',
    'Hani',
    'Arab',
    'Deva',
    'Cyrl',
    'Beng',
    'Hira',
    'Kana',
    'Telu',
    'Hang',
    'Taml',
    'Thai',
    'Gujr',
    'Knda',
    'Ethi',
    'Khmr',
    'Grek',
    'Hebr',
  ]
  const characterSetsPreview: Record<string, string> = {
    Latn: 'ABC',
    Hani: '汉漢',
    Arab: 'اعب',
    Deva: 'अआइ',
    Cyrl: 'АБВ',
    Beng: 'অআই',
    Hira: 'あい',
    Kana: 'アイ',
    Telu: 'అఆఇ',
    Hang: '가나다',
    Taml: 'அஆஇ',
    Thai: 'กขค',
    Gujr: 'અઆઇ',
    Knda: 'ಅಆಇ',
    Ethi: 'ሀሁሂ',
    Khmr: 'កខគ',
    Grek: 'ΑΒΓ',
    Hebr: 'אבג',
  }

  const scriptNames = new Intl.DisplayNames([navigator.language, 'en'], { type: 'script' })
  const scriptName = (set: string) => scriptNames.of(set)
</script>

<Accordion name={DBState.db.banCharacterset.map(scriptName).join(', ') || language.none} variant="card">
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
    {#each characterSets as set (set)}
      <Button
        className={`w-full justify-start whitespace-normal${DBState.db.banCharacterset.includes(set) ? '' : ' text-subtext'}`}
        size="sm"
        variant={DBState.db.banCharacterset.includes(set) ? 'primary' : 'outline'}
        onclick={() => {
          if (DBState.db.banCharacterset.includes(set)) {
            DBState.db.banCharacterset = DBState.db.banCharacterset.filter(item => item !== set)
          } else {
            DBState.db.banCharacterset.push(set)
          }
        }}
      >
        {scriptName(set)} ({characterSetsPreview[set]})
      </Button>
    {/each}
  </div>
</Accordion>
