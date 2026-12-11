#!/bin/sh
# Rafraîchit la copie locale des tarifs, utilisée quand l'API n'est pas joignable depuis la page.
set -e
cd "$(dirname "$0")"
json=$(curl -fsS 'https://open-dpe.fr/api/v1/electricity.php?tarif=EDF_bleu')
printf '%s' "$json" | python3 -c 'import json,sys; json.load(sys.stdin)["options"]["heures_creuses"]["prix_kWh"]["HP"]'
printf '// Généré par maj-tarifs.sh\nglobalThis.TARIF_EDF = %s;\n' "$json" > js/tarifs.js
