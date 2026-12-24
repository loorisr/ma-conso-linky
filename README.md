# Ma conso Linky

Page web qui analyse la consommation électrique à partir des exports EDF (CSV) ou Enedis (CSV ou XLSX).
Tout est calculé dans le navigateur : les relevés ne sont envoyés nulle part.

**Page : https://loorisr.github.io/ma-conso-linky/**

![Synthèse : consommation des 12 derniers mois, coût et points à retenir](docs/captures/synthese.png)

Les captures utilisent les données fictives du dossier `exemples/` (3 ans, maison chauffée à l'électricité près de Lyon).

| | |
|---|---|
| ![Consommation mois par mois et tableau de tous les mois](docs/captures/mois.png) | ![Heures pleines, heures creuses et couleurs Tempo](docs/captures/heures-creuses.png) |
| ![Consommation par heure et heatmap heure par heure](docs/captures/heure-par-heure.png) | ![Consommation quotidienne selon la température](docs/captures/temperature.png) |
| ![Consommation par année et sur 12 mois glissants](docs/captures/annees.png) | ![Calendrier jour par jour](docs/captures/jour-par-jour.png) |

Mode sombre et mobile :

<img src="docs/captures/sombre.png" alt="Heatmap horaire en mode sombre" width="66%"> <img src="docs/captures/mobile.png" alt="Page sur mobile" width="30%">

## Utilisation

Ouvrir la page et déposer son export. Depuis une copie locale : ouvrir `index.html` (aucune installation).

Formats lus :
- EDF : index (`mes-index-elec-.csv`), consommation quotidienne, puissances à la demi-heure ;
- Enedis : CSV `Horodate;Valeur` (quotidien ou 30 min) et XLSX `…_Export_energie_Consommation_….xlsx` (feuille `Date` / `Valeur (en kWh)`).

Les trois formats EDF et l'export XLSX Enedis quotidien ont été vérifiés sur de vrais exports. Le CSV Enedis n'est testé que sur des fichiers reconstitués.

Le XLSX est décompressé dans le navigateur (`DecompressionStream`, navigateurs de 2023 et plus), sans bibliothèque.

## Comment c'est calculé

- L'index daté du jour J est celui du début de J : la différence avec J+1 est la consommation de J.
- Quand les relevés sont espacés, la consommation est répartie également entre les jours. Un mois calculé ainsi est marqué « estimé », ou masqué au-delà de 31 jours d'écart.
- Les euros utilisent les prix saisis (par défaut le Tarif Bleu EDF), hors abonnement.
- L'effet du froid vient d'une droite ajustée sur la consommation et la température du jour. C'est une estimation.
- Avec le seul fichier 30 min, les heures creuses sont déduites de l'heure des mesures (plage réglable à la minute, `22h30-6h30` ou `1h-7h, 12h-14h`, 22h-6h par défaut), et les couleurs Tempo viennent du calendrier publié par api-couleur-tempo.fr.
- L'option souscrite est lue dans les colonnes de l'index. Sans index, la page ne la connaît pas : il faut la choisir dans la liste.
- Les options Heures creuses et Tempo ne sont comparées que si la répartition est connue sur presque toute la période (90 % de la consommation, par tranches de 30 jours).

## Confidentialité

La page ne peut contacter que trois services (règle CSP dans `index.html`) : open-dpe.fr pour les tarifs, api-couleur-tempo.fr pour le calendrier Tempo, et Open-Meteo si on indique sa commune.
Aucun relevé ne leur est envoyé.
Les relevés sont mémorisés dans le `localStorage` du navigateur ; « Effacer mes données » les supprime.
Le `.gitignore` exclut les CSV et images : ne pas les publier, ils révèlent les périodes d'absence.

## Tarifs

La page lit `https://open-dpe.fr/api/v1/electricity.php?tarif=EDF_bleu`. Si c'est impossible, elle utilise la copie `js/tarifs.js`, à rafraîchir avec `./maj-tarifs.sh`. Tous les prix du kWh, Tempo compris, peuvent être modifiés à la main.

## Données d'exemple

`exemples/` contient deux faux exports EDF : index heures pleines/creuses et puissances à la demi-heure. Pour les régénérer :

    node outils/generer-exemple.js [date de fin AAAA-MM-JJ]

Le script lit les vraies températures de Lyon sur Open-Meteo pour que la consommation fictive en dépende.

## Tests

    node --test tests/*.test.js

Ils sont lancés par GitHub Actions à chaque push et pull request.

## Licence

MIT, voir [LICENSE](LICENSE).
